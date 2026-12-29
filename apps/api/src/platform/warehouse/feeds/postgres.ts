// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The PostgreSQL writer (ADR 0061). It resolves the host once and checks the
// address as every outbound connection is checked (ADR 0010), unless the
// operator allows private networks, then connects to that address with TLS
// checked against the host name. The whole batch is one transaction in the
// destination: a run either lands whole or changes nothing.
//
// Tables are made if missing, with the model's columns and primary key, and
// a column the model has gained is added, nullable. Versions are written
// with INSERT ... ON CONFLICT on the surrogate key, so a repeat changes
// nothing; the calendar and rollups are deleted and written again. Each
// table that keeps history gets its `_current` view. `fairfold_feed` holds
// one row: the model version, the last change number and when it was sent.

import { connectOutside, type OutsideClient } from '@pixel-scientists/db/outside';
import type { FeedProblem, PostgresTarget } from '@pixel-scientists/domain/warehouse';

import {
  checkedAddress,
  serverName,
  systemResolve,
  type Resolve,
} from '../../../outbound/connect.ts';
import { OutboundError } from '../../../outbound/errors.ts';
import { LIMITS } from '../../../outbound/limits.ts';
import { egressProxy, openTunnel, PUBLIC_PORT } from '../../../outbound/tunnel.ts';
import type { PublishedTable } from '../publish.ts';
import { FEED_TABLE, FeedFailure, safeName, type FeedBatch, type FeedWriter } from './writer.ts';

/** Bind parameters in one statement, under PostgreSQL's 65535. */
const MAX_PARAMETERS = 30_000;
const MAX_ROWS = 1_000;
const TIMEOUT_MILLIS = 60_000;

export const quoted = (name: string): string => `"${safeName(name)}"`;

const TLS_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_SSL_WRONG_VERSION_NUMBER',
]);

const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
]);

/** The problem a funder can act on, from a driver or network error. */
export function postgresProblem(error: unknown): FeedFailure {
  if (error instanceof FeedFailure) return error;
  if (error instanceof OutboundError) {
    return new FeedFailure(
      error.code === 'address_refused' || error.code === 'host_not_allowed'
        ? error.code
        : 'unreachable',
    );
  }
  const code = (error as { code?: unknown } | null)?.code;
  const failure = new FeedFailure(postgresProblemCode(error, code));
  if (typeof code === 'string') failure.reason = code;
  return failure;
}

function postgresProblemCode(error: unknown, code: unknown): FeedProblem {
  const message = error instanceof Error ? error.message : '';
  if (typeof code === 'string') {
    if (code === '28P01' || code === '28000') return 'signed_out';
    if (code === '42501') return 'not_allowed';
    if (code === '3D000' || code === '3F000') return 'not_found';
    if (code.startsWith('22') || code.startsWith('23')) return 'refused_data';
    if (TLS_CODES.has(code)) return 'tls_failed';
    if (NETWORK_CODES.has(code)) return 'unreachable';
    if (/^[0-9A-Z]{5}$/.test(code)) return 'target_failed';
  }
  if (/SSL|certificate/i.test(message)) return 'tls_failed';
  if (/timeout|terminated|Connection/i.test(message)) return 'unreachable';
  return 'target_failed';
}

function createTable(schema: string, table: PublishedTable): string {
  const columns = table.columns.map(
    ({ name, type, nullable }) => `${quoted(name)} ${type}${nullable ? '' : ' NOT NULL'}`,
  );
  return (
    `CREATE TABLE IF NOT EXISTS ${quoted(schema)}.${quoted(table.name)} ` +
    `(${columns.join(', ')}, PRIMARY KEY (${quoted(table.key)}))`
  );
}

async function writeRows(
  client: OutsideClient,
  schema: string,
  table: PublishedTable,
  upsert: boolean,
): Promise<void> {
  if (table.rows.length === 0) return;
  const names = table.columns.map(({ name }) => quoted(name));
  const perStatement = Math.max(
    1,
    Math.min(MAX_ROWS, Math.floor(MAX_PARAMETERS / table.columns.length)),
  );
  const update = table.columns
    .filter(({ name }) => name !== table.key)
    .map(({ name }) => `${quoted(name)} = EXCLUDED.${quoted(name)}`);
  const conflict = upsert
    ? ` ON CONFLICT (${quoted(table.key)}) DO ${update.length === 0 ? 'NOTHING' : `UPDATE SET ${update.join(', ')}`}`
    : '';
  for (let start = 0; start < table.rows.length; start += perStatement) {
    const rows = table.rows.slice(start, start + perStatement);
    const values: unknown[] = [];
    const tuples = rows.map((row) => {
      const cells = row.map((value, index) => {
        values.push(value);
        return `$${String(values.length)}::${table.columns[index]?.type ?? 'text'}`;
      });
      return `(${cells.join(', ')})`;
    });
    await client.query(
      `INSERT INTO ${quoted(schema)}.${quoted(table.name)} (${names.join(', ')}) VALUES ${tuples.join(', ')}${conflict}`,
      values,
    );
  }
}

export interface PostgresOptions {
  readonly target: PostgresTarget;
  readonly password: string;
  /** Private addresses, and plain connections to them, are allowed. */
  readonly privateNetwork: boolean;
  readonly resolve?: Resolve;
  readonly connect?: typeof connectOutside;
}

/** Connects to the funder's database, its address checked first, or throws a FeedFailure that says why not. */
export async function connectWarehouse(options: PostgresOptions): Promise<OutsideClient> {
  const { target } = options;
  if (!target.tls && !options.privateNetwork) throw new FeedFailure('address_refused');
  try {
    const resolve = options.resolve ?? systemResolve;
    const proxy = egressProxy(PUBLIC_PORT);
    const reached =
      proxy !== undefined
        ? // The outgoing proxy resolves the host and checks its address.
          {
            address: target.host,
            socket: await openTunnel(
              proxy,
              { host: target.host, port: target.port },
              LIMITS.connectMs,
            ),
          }
        : {
            address: options.privateNetwork
              ? ((await resolve(target.host.replace(/^\[|\]$/g, '')))[0] ?? target.host)
              : await checkedAddress(target.host, resolve),
          };
    return await (options.connect ?? connectOutside)({
      ...reached,
      serverName: target.tls ? serverName(target.host) : undefined,
      port: target.port,
      database: target.database,
      user: target.user,
      password: options.password,
      tls: target.tls,
      timeoutMillis: TIMEOUT_MILLIS,
    });
  } catch (error) {
    throw postgresProblem(error);
  }
}

export function postgresWriter(options: PostgresOptions): FeedWriter {
  const { target } = options;
  const schema = safeName(target.schema);
  return {
    async write(batch: FeedBatch): Promise<void> {
      const client = await connectWarehouse(options);
      try {
        await client.query('BEGIN');
        const { rows: found } = await client.query(
          'SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = $1',
          [schema],
        );
        if (found.length === 0) await client.query(`CREATE SCHEMA ${quoted(schema)}`);
        for (const table of batch.tables) {
          await client.query(createTable(schema, table));
          for (const { name, type } of table.columns) {
            await client.query(
              `ALTER TABLE ${quoted(schema)}.${quoted(table.name)} ADD COLUMN IF NOT EXISTS ${quoted(name)} ${type}`,
            );
          }
        }
        for (const table of batch.tables) {
          const replace = batch.whole || table.view === undefined;
          if (replace) await client.query(`DELETE FROM ${quoted(schema)}.${quoted(table.name)}`);
          await writeRows(client, schema, table, !replace);
          if (table.view !== undefined) {
            await client.query(
              `CREATE OR REPLACE VIEW ${quoted(schema)}.${quoted(table.view)} AS ` +
                `SELECT * FROM ${quoted(schema)}.${quoted(table.name)} WHERE "is_current"`,
            );
          }
        }
        await client.query(
          `CREATE TABLE IF NOT EXISTS ${quoted(schema)}.${quoted(FEED_TABLE)} ` +
            '(model_version integer NOT NULL, sent_through bigint NOT NULL, sent_at timestamptz NOT NULL)',
        );
        await client.query(`DELETE FROM ${quoted(schema)}.${quoted(FEED_TABLE)}`);
        await client.query(
          `INSERT INTO ${quoted(schema)}.${quoted(FEED_TABLE)} (model_version, sent_through, sent_at) VALUES ($1, $2, $3)`,
          [batch.modelVersion, batch.sentThrough, batch.sentAt.toISOString()],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw postgresProblem(error);
      } finally {
        await client.end().catch(() => undefined);
      }
    },
  };
}
