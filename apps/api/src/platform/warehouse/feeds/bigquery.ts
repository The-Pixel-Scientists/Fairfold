// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The BigQuery writer (ADR 0061), over BigQuery's REST API. It signs in with
// the feed's service account key (a JWT, RS256, exchanged at Google's token
// endpoint, which is fixed here whatever the key file names) or, where the
// operator allows it, with the identity the server runs as, from the Google
// Cloud metadata server. The dataset must exist: a feed never makes one.
//
// One DDL script makes each missing table, with its primary key (NOT
// ENFORCED, as BigQuery keeps keys) and adds any column the model has
// gained. Each table's rows are loaded as newline-delimited JSON into a
// staging table, then one script merges them in on the surrogate key, or
// replaces the table for the calendar, the rollups and a whole send, and
// drops the staging table. The `_current` views and the `fairfold_feed`
// table come last. A repeat of the same batch changes nothing.

import { createSign, randomUUID } from 'node:crypto';

import type {
  BigQueryTarget,
  FeedProblem,
  WarehouseType,
} from '@pixel-scientists/domain/warehouse';

import { OutboundError } from '../../../outbound/errors.ts';
import type { PublishedTable } from '../publish.ts';
import { FEED_TABLE, FeedFailure, safeName, type FeedBatch, type FeedWriter } from './writer.ts';

const API = 'https://bigquery.googleapis.com/bigquery/v2';
const UPLOAD = 'https://bigquery.googleapis.com/upload/bigquery/v2';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/bigquery';
/** The metadata server's token for the identity the server runs as. */
export const METADATA_TOKEN_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

/** Keeps each upload part well under the multipart limit. */
const MAX_PART_BYTES = 4 * 1024 * 1024;
const POLL_MILLIS = 1_000;
const MAX_WAIT_MILLIS = 10 * 60_000;
/** Rows asked for at a time when a query's results are read back. */
const RESULT_PAGE = 5_000;

const TYPES: Readonly<Record<WarehouseType, string>> = {
  uuid: 'STRING',
  text: 'STRING',
  integer: 'INT64',
  bigint: 'INT64',
  numeric: 'NUMERIC',
  boolean: 'BOOL',
  date: 'DATE',
  timestamptz: 'TIMESTAMP',
};

export interface ServiceAccountKey {
  readonly client_email: string;
  readonly private_key: string;
}

export type BigQueryCredential =
  { readonly kind: 'key'; readonly key: ServiceAccountKey } | { readonly kind: 'hosting' };

export interface BigQueryOptions {
  readonly target: BigQueryTarget;
  readonly credential: BigQueryCredential;
  /** For Google's APIs: the outbound dispatcher's fetch. */
  readonly fetch: typeof fetch;
  /** For the metadata server only, pinned to it (pinnedFetch). */
  readonly metadataFetch: typeof fetch;
  /** Called while a job runs, so the caller's database transaction is never idle for long. */
  readonly idle: () => Promise<void>;
  readonly now?: () => Date;
  readonly sleep?: (millis: number) => Promise<void>;
  /** Makes a job id; random by default. */
  readonly jobId?: () => string;
}

const base64url = (value: string | Buffer): string => Buffer.from(value).toString('base64url');

/** A signed JWT for Google's token endpoint (RFC 7523). */
export function signedAssertion(key: ServiceAccountKey, now: Date): string {
  const issued = Math.floor(now.getTime() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(
    JSON.stringify({
      iss: key.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: issued,
      exp: issued + 3600,
    }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${signer.sign(key.private_key, 'base64url')}`;
}

/** The problem for an HTTP status from a Google API. */
function statusProblem(status: number, reason?: string): FeedFailure {
  if (status === 401) return new FeedFailure('signed_out');
  if (status === 403) return new FeedFailure(reason === 'notFound' ? 'not_found' : 'not_allowed');
  if (status === 404) return new FeedFailure('not_found');
  if (status === 400) return new FeedFailure('refused_data');
  return new FeedFailure('target_failed');
}

function jobProblem(reason: unknown): FeedFailure {
  const failure = new FeedFailure(jobProblemCode(reason));
  if (typeof reason === 'string') failure.reason = reason;
  return failure;
}

function jobProblemCode(reason: unknown): FeedProblem {
  switch (reason) {
    case 'accessDenied':
      return 'not_allowed';
    case 'notFound':
      return 'not_found';
    case 'invalid':
    case 'invalidQuery':
      return 'refused_data';
    default:
      return 'target_failed';
  }
}

/** `fetch` wraps the refusal it met in an error of its own. */
const networkProblem = (error: unknown): FeedFailure => {
  if (error instanceof FeedFailure) return error;
  const met = error instanceof Error && error.cause instanceof OutboundError ? error.cause : error;
  return new FeedFailure(
    met instanceof OutboundError &&
      (met.code === 'address_refused' || met.code === 'host_not_allowed')
      ? met.code
      : 'unreachable',
  );
};

/** The value as BigQuery's JSON loader takes it. */
function jsonValue(value: string | number | boolean | null, type: WarehouseType): unknown {
  if (value === null) return null;
  if (type === 'numeric' && typeof value === 'number') return String(value);
  return value;
}

/** Newline-delimited JSON for the rows, in parts no larger than the limit. */
export function ndjsonParts(table: PublishedTable, limit = MAX_PART_BYTES): string[] {
  const parts: string[] = [];
  let current = '';
  for (const row of table.rows) {
    const line = `${JSON.stringify(
      Object.fromEntries(
        table.columns.map((column, index) => [
          column.name,
          jsonValue(row[index] ?? null, column.type),
        ]),
      ),
    )}\n`;
    if (current.length > 0 && Buffer.byteLength(current) + Buffer.byteLength(line) > limit) {
      parts.push(current);
      current = '';
    }
    current += line;
  }
  if (current.length > 0) parts.push(current);
  return parts;
}

const stageName = (table: PublishedTable): string => safeName(`_fairfold_stage_${table.name}`);

/** One signed-in conversation with BigQuery's REST API, which the writer and the reader share. */
export function bigQueryClient(options: BigQueryOptions) {
  const { target } = options;
  const now = options.now ?? (() => new Date());
  const sleep =
    options.sleep ?? ((millis: number) => new Promise((done) => setTimeout(done, millis)));
  const newJobId = options.jobId ?? (() => `fairfold_${randomUUID().replaceAll('-', '')}`);
  const project = target.project;
  const dataset = target.dataset;
  const path = (name: string) => `\`${project}.${dataset}.${safeName(name)}\``;

  async function token(): Promise<string> {
    let response: Response;
    try {
      if (options.credential.kind === 'hosting') {
        response = await options.metadataFetch(METADATA_TOKEN_URL, {
          headers: { 'Metadata-Flavor': 'Google' },
        });
        if (!response.ok) throw new FeedFailure('no_hosting_identity');
      } else {
        response = await options.fetch(TOKEN_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion: signedAssertion(options.credential.key, now()),
          }).toString(),
        });
        if (response.status === 400 || response.status === 401) {
          throw new FeedFailure('signed_out');
        }
        if (!response.ok) throw new FeedFailure('target_failed');
      }
    } catch (error) {
      if (options.credential.kind === 'hosting' && !(error instanceof FeedFailure)) {
        throw new FeedFailure('no_hosting_identity');
      }
      if (error instanceof Error && error.message.includes('PRIVATE KEY')) {
        throw new FeedFailure('signed_out');
      }
      throw networkProblem(error);
    }
    const body = (await response.json()) as { access_token?: unknown };
    if (typeof body.access_token !== 'string') throw new FeedFailure('target_failed');
    return body.access_token;
  }

  async function call(
    bearer: string,
    url: string,
    init: { method?: string; body?: string; contentType?: string } = {},
  ): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await options.fetch(url, {
        method: init.method ?? 'GET',
        headers: {
          authorization: `Bearer ${bearer}`,
          ...(init.body === undefined
            ? {}
            : { 'content-type': init.contentType ?? 'application/json' }),
        },
        ...(init.body === undefined ? {} : { body: init.body }),
      });
    } catch (error) {
      throw networkProblem(error);
    }
    const text = await response.text();
    let body: Record<string, unknown>;
    try {
      body = text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
    } catch {
      body = {};
    }
    if (!response.ok) {
      const errors = (body['error'] as { errors?: { reason?: string }[] } | undefined)?.errors;
      throw statusProblem(response.status, errors?.[0]?.reason);
    }
    return body;
  }

  /** Waits for a job to finish, keeping the caller's transaction awake. */
  async function finish(bearer: string, job: Record<string, unknown>, location: string) {
    const started = now().getTime();
    let current = job;
    for (;;) {
      const status = current['status'] as
        { state?: string; errorResult?: { reason?: string } } | undefined;
      if (status?.state === 'DONE') {
        if (status.errorResult !== undefined) throw jobProblem(status.errorResult.reason);
        return;
      }
      if (now().getTime() - started > MAX_WAIT_MILLIS) throw new FeedFailure('target_failed');
      await options.idle();
      await sleep(POLL_MILLIS);
      const reference = current['jobReference'] as { jobId?: string } | undefined;
      if (typeof reference?.jobId !== 'string') throw new FeedFailure('target_failed');
      current = await call(
        bearer,
        `${API}/projects/${project}/jobs/${encodeURIComponent(reference.jobId)}?location=${encodeURIComponent(location)}`,
      );
    }
  }

  /** Runs a query to its end and answers its job's id. */
  async function query(bearer: string, location: string, sql: string): Promise<string> {
    const jobId = newJobId();
    const job = await call(bearer, `${API}/projects/${project}/jobs`, {
      method: 'POST',
      body: JSON.stringify({
        jobReference: { projectId: project, jobId, location },
        configuration: { query: { query: sql, useLegacySql: false } },
      }),
    });
    await finish(bearer, job, location);
    return jobId;
  }

  /** Where the dataset is, which every job in it names. */
  async function locate(bearer: string): Promise<string> {
    const found = await call(
      bearer,
      `${API}/projects/${project}/datasets/${encodeURIComponent(dataset)}`,
    );
    return typeof found['location'] === 'string' ? found['location'] : 'US';
  }

  /** The rows a finished query found, a page at a time, every cell as text. */
  async function results(
    bearer: string,
    location: string,
    jobId: string,
  ): Promise<(string | null)[][]> {
    const rows: (string | null)[][] = [];
    let page: string | undefined;
    do {
      const url = new URL(`${API}/projects/${project}/queries/${encodeURIComponent(jobId)}`);
      url.searchParams.set('location', location);
      url.searchParams.set('maxResults', String(RESULT_PAGE));
      if (page !== undefined) url.searchParams.set('pageToken', page);
      const body = await call(bearer, url.href);
      for (const row of (body['rows'] ?? []) as { f?: { v?: unknown }[] }[]) {
        rows.push((row.f ?? []).map(({ v }) => (typeof v === 'string' ? v : null)));
      }
      page = typeof body['pageToken'] === 'string' ? body['pageToken'] : undefined;
      await options.idle();
    } while (page !== undefined);
    return rows;
  }

  return { project, dataset, newJobId, path, token, call, finish, query, locate, results };
}

export function bigQueryWriter(options: BigQueryOptions): FeedWriter {
  const { project, dataset, newJobId, path, token, call, finish, query, locate } =
    bigQueryClient(options);

  async function load(
    bearer: string,
    location: string,
    table: PublishedTable,
    part: string,
    first: boolean,
  ): Promise<void> {
    const boundary = `fairfold_${newJobId()}`;
    const configuration = {
      jobReference: { projectId: project, jobId: newJobId(), location },
      configuration: {
        load: {
          destinationTable: { projectId: project, datasetId: dataset, tableId: stageName(table) },
          sourceFormat: 'NEWLINE_DELIMITED_JSON',
          writeDisposition: first ? 'WRITE_TRUNCATE' : 'WRITE_APPEND',
          createDisposition: 'CREATE_IF_NEEDED',
          schema: {
            fields: table.columns.map(({ name, type }) => ({
              name,
              type: TYPES[type],
              mode: 'NULLABLE',
            })),
          },
        },
      },
    };
    const body =
      `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(configuration)}\r\n` +
      `--${boundary}\r\ncontent-type: application/octet-stream\r\n\r\n${part}\r\n--${boundary}--\r\n`;
    const job = await call(bearer, `${UPLOAD}/projects/${project}/jobs?uploadType=multipart`, {
      method: 'POST',
      body,
      contentType: `multipart/related; boundary=${boundary}`,
    });
    await finish(bearer, job, location);
  }

  function ddl(tables: readonly PublishedTable[]): string {
    const statements: string[] = [];
    for (const table of tables) {
      const columns = table.columns.map(
        ({ name, type, nullable }) =>
          `${safeName(name)} ${TYPES[type]}${nullable ? '' : ' NOT NULL'}`,
      );
      statements.push(
        `CREATE TABLE IF NOT EXISTS ${path(table.name)} (${columns.join(', ')}, ` +
          `PRIMARY KEY (${safeName(table.key)}) NOT ENFORCED);`,
      );
      statements.push(
        `ALTER TABLE ${path(table.name)} ${table.columns
          .map(({ name, type }) => `ADD COLUMN IF NOT EXISTS ${safeName(name)} ${TYPES[type]}`)
          .join(', ')};`,
      );
    }
    statements.push(
      `CREATE TABLE IF NOT EXISTS ${path(FEED_TABLE)} ` +
        '(model_version INT64 NOT NULL, sent_through INT64 NOT NULL, sent_at TIMESTAMP NOT NULL);',
    );
    return statements.join('\n');
  }

  function merge(table: PublishedTable, replace: boolean): string {
    const names = table.columns.map(({ name }) => safeName(name));
    const list = names.join(', ');
    const drop = `DROP TABLE IF EXISTS ${path(stageName(table))};`;
    if (replace) {
      return [
        'BEGIN TRANSACTION;',
        `DELETE FROM ${path(table.name)} WHERE TRUE;`,
        `INSERT INTO ${path(table.name)} (${list}) SELECT ${list} FROM ${path(stageName(table))};`,
        'COMMIT TRANSACTION;',
        drop,
      ].join('\n');
    }
    const key = safeName(table.key);
    const set = names.filter((name) => name !== key).map((name) => `${name} = s.${name}`);
    return [
      `MERGE ${path(table.name)} t USING ${path(stageName(table))} s ON t.${key} = s.${key}`,
      set.length === 0 ? '' : `WHEN MATCHED THEN UPDATE SET ${set.join(', ')}`,
      `WHEN NOT MATCHED THEN INSERT (${list}) VALUES (${names.map((name) => `s.${name}`).join(', ')});`,
      drop,
    ]
      .filter((line) => line !== '')
      .join('\n');
  }

  return {
    async write(batch: FeedBatch): Promise<void> {
      const bearer = await token();
      const location = await locate(bearer);

      await query(bearer, location, ddl(batch.tables));
      for (const table of batch.tables) {
        const replace = batch.whole || table.view === undefined;
        const parts = ndjsonParts(table);
        if (parts.length === 0 && !replace) continue;
        if (parts.length === 0) {
          await query(bearer, location, `DELETE FROM ${path(table.name)} WHERE TRUE;`);
          continue;
        }
        for (const [index, part] of parts.entries()) {
          await load(bearer, location, table, part, index === 0);
        }
        await query(bearer, location, merge(table, replace));
      }
      const views = batch.tables.flatMap((table) =>
        table.view === undefined
          ? []
          : [
              `CREATE OR REPLACE VIEW ${path(table.view)} AS SELECT * FROM ${path(table.name)} WHERE is_current;`,
            ],
      );
      await query(
        bearer,
        location,
        [
          ...views,
          `DELETE FROM ${path(FEED_TABLE)} WHERE TRUE;`,
          `INSERT INTO ${path(FEED_TABLE)} (model_version, sent_through, sent_at) VALUES ` +
            `(${String(batch.modelVersion)}, ${/^\d+$/.test(batch.sentThrough) ? batch.sentThrough : '0'}, ` +
            `TIMESTAMP '${batch.sentAt.toISOString()}');`,
        ].join('\n'),
      );
    },
  };
}
