// SPDX-License-Identifier: AGPL-3.0-or-later

import { createVerify, generateKeyPairSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { PublishedTable } from '../publish.ts';
import {
  bigQueryWriter,
  METADATA_TOKEN_URL,
  ndjsonParts,
  signedAssertion,
  type BigQueryCredential,
} from './bigquery.ts';
import { FeedFailure, type FeedBatch } from './writer.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = {
  client_email: 'feed@example-project.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
};

const programme: PublishedTable = {
  table: 'programme',
  name: 'dim_programme',
  key: 'programme_sk',
  columns: [
    { name: 'programme_sk', type: 'bigint', nullable: false, source: { kind: 'sk' } },
    {
      name: 'programme_id',
      type: 'uuid',
      nullable: false,
      source: { kind: 'column', column: 'id' },
    },
    { name: 'name', type: 'text', nullable: true, source: { kind: 'column', column: 'name' } },
    { name: 'is_current', type: 'boolean', nullable: false, source: { kind: 'is_current' } },
  ],
  rows: [
    ['7', '0190a2f0-0000-7000-8000-00000000000a', 'Community "growing"\nfund', true],
    ['8', '0190a2f0-0000-7000-8000-00000000000b', null, false],
  ],
  view: 'dim_programme_current',
};

const months: PublishedTable = {
  table: 'commitment_month',
  name: 'agg_commitment_month',
  key: 'id',
  columns: [
    { name: 'id', type: 'text', nullable: false, source: { kind: 'column', column: 'id' } },
    {
      name: 'amount_minor',
      type: 'numeric',
      nullable: false,
      source: { kind: 'column', column: 'amount_minor' },
    },
  ],
  rows: [['a:2027-01-01:GBP', 1500.5]],
};

const batch = (whole: boolean): FeedBatch => ({
  tables: [programme, months],
  whole,
  modelVersion: 7,
  sentThrough: '42',
  sentAt: new Date('2026-12-15T09:40:00Z'),
});

interface Call {
  url: string;
  method: string;
  body: string;
  headers: Record<string, string>;
}

/** A BigQuery that answers every job as done at once, unless told otherwise. */
function fakeGoogle(answers: { dataset?: number; job?: Record<string, unknown> } = {}) {
  const calls: Call[] = [];
  const answer = (input: string | URL | Request, init?: RequestInit): Response => {
    const url = input instanceof Request ? input.url : input.toString();
    const call = {
      url,
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? init.body : '',
      headers: (init?.headers ?? {}) as Record<string, string>,
    };
    calls.push(call);
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    if (url === 'https://oauth2.googleapis.com/token') return json(200, { access_token: 'tok' });
    if (url === METADATA_TOKEN_URL) return json(200, { access_token: 'host-tok' });
    if (url.includes('/datasets/')) {
      return answers.dataset === undefined
        ? json(200, { location: 'europe-west2' })
        : json(answers.dataset, { error: { errors: [{ reason: 'accessDenied' }] } });
    }
    if (url.includes('/jobs')) {
      return json(200, {
        jobReference: { jobId: 'job_1' },
        status: { state: 'DONE' },
        ...answers.job,
      });
    }
    return json(404, {});
  };
  const fetcher = ((input: string | URL | Request, init?: RequestInit) =>
    Promise.resolve(answer(input, init))) as typeof fetch;
  return { calls, fetcher };
}

const writerWith = (fetcher: typeof fetch, credential: BigQueryCredential = { kind: 'key', key }) =>
  bigQueryWriter({
    target: { project: 'example-project', dataset: 'fairfold_data' },
    credential,
    fetch: fetcher,
    metadataFetch: fetcher,
    idle: () => Promise.resolve(),
    now: () => new Date('2026-12-15T09:40:00Z'),
    sleep: () => Promise.resolve(),
    jobId: () => 'job_x',
  });

describe('the BigQuery writer', () => {
  it('signs a JWT for the fixed token endpoint with the key', () => {
    const jwt = signedAssertion(key, new Date('2026-12-15T09:40:00Z'));
    const [header = '', claims = '', signature = ''] = jwt.split('.');
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${header}.${claims}`);
    expect(verifier.verify(publicKey, signature, 'base64url')).toBe(true);
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
      iss: key.client_email,
      scope: 'https://www.googleapis.com/auth/bigquery',
      aud: 'https://oauth2.googleapis.com/token',
      iat: 1_797_327_600,
      exp: 1_797_331_200,
    });
  });

  it('makes missing tables with their keys, merges versions and replaces the rollups', async () => {
    const { calls, fetcher } = fakeGoogle();
    await writerWith(fetcher).write(batch(false));
    const queries = calls
      .filter((call) => call.url.endsWith('/projects/example-project/jobs'))
      .map((call) => JSON.parse(call.body) as { configuration: { query: { query: string } } })
      .map((job) => job.configuration.query.query);
    expect(queries[0]).toContain(
      'CREATE TABLE IF NOT EXISTS `example-project.fairfold_data.dim_programme` (programme_sk INT64 NOT NULL, programme_id STRING NOT NULL, name STRING, is_current BOOL NOT NULL, PRIMARY KEY (programme_sk) NOT ENFORCED);',
    );
    expect(queries[0]).toContain('ADD COLUMN IF NOT EXISTS amount_minor NUMERIC');
    expect(queries[1]).toContain(
      'MERGE `example-project.fairfold_data.dim_programme` t USING `example-project.fairfold_data._fairfold_stage_dim_programme` s ON t.programme_sk = s.programme_sk',
    );
    expect(queries[2]).toContain(
      'DELETE FROM `example-project.fairfold_data.agg_commitment_month` WHERE TRUE;',
    );
    expect(queries[3]).toContain(
      'CREATE OR REPLACE VIEW `example-project.fairfold_data.dim_programme_current` AS SELECT * FROM `example-project.fairfold_data.dim_programme` WHERE is_current;',
    );
    expect(queries[3]).toContain("(7, 42, TIMESTAMP '2026-12-15T09:40:00.000Z')");

    const uploads = calls.filter((call) => call.url.includes('/upload/'));
    expect(uploads).toHaveLength(2);
    expect(uploads[0]?.headers['content-type']).toMatch(/^multipart\/related; boundary=/);
    expect(uploads[0]?.body).toContain('"writeDisposition":"WRITE_TRUNCATE"');
    expect(uploads[0]?.body).toContain(
      '{"programme_sk":"7","programme_id":"0190a2f0-0000-7000-8000-00000000000a","name":"Community \\"growing\\"\\nfund","is_current":true}',
    );
    expect(uploads[1]?.body).toContain('{"id":"a:2027-01-01:GBP","amount_minor":"1500.5"}');
    for (const call of calls.filter((each) => each.url.includes('bigquery.googleapis.com'))) {
      expect(call.headers['authorization']).toBe('Bearer tok');
    }
  });

  it('replaces every table when the batch is whole', async () => {
    const { calls, fetcher } = fakeGoogle();
    await writerWith(fetcher).write(batch(true));
    const merges = calls.filter((call) => call.body.includes('MERGE '));
    expect(merges).toHaveLength(0);
    expect(
      calls.some((call) =>
        call.body.includes('DELETE FROM `example-project.fairfold_data.dim_programme` WHERE TRUE;'),
      ),
    ).toBe(true);
  });

  it('signs in as the server from the metadata server, with no key', async () => {
    const { calls, fetcher } = fakeGoogle();
    await writerWith(fetcher, { kind: 'hosting' }).write(batch(false));
    expect(calls[0]?.url).toBe(METADATA_TOKEN_URL);
    expect(calls[0]?.headers['Metadata-Flavor']).toBe('Google');
    expect(calls.some((call) => call.url.includes('oauth2'))).toBe(false);
    expect(calls[1]?.headers['authorization']).toBe('Bearer host-tok');
  });

  it('says what went wrong in words a funder can act on', async () => {
    const refused = fakeGoogle({ dataset: 403 });
    await expect(writerWith(refused.fetcher).write(batch(false))).rejects.toEqual(
      new FeedFailure('not_allowed'),
    );
    const missing = fakeGoogle({ dataset: 404 });
    await expect(writerWith(missing.fetcher).write(batch(false))).rejects.toMatchObject({
      problem: 'not_found',
    });
    const bad = fakeGoogle({
      job: { status: { state: 'DONE', errorResult: { reason: 'invalid' } } },
    });
    await expect(writerWith(bad.fetcher).write(batch(false))).rejects.toMatchObject({
      problem: 'refused_data',
    });
    const down = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
    await expect(writerWith(down).write(batch(false))).rejects.toMatchObject({
      problem: 'unreachable',
    });
    await expect(writerWith(down, { kind: 'hosting' }).write(batch(false))).rejects.toMatchObject({
      problem: 'no_hosting_identity',
    });
  });

  it('splits rows into parts no larger than the limit', () => {
    const parts = ndjsonParts(programme, 150);
    expect(parts).toHaveLength(2);
    expect(parts.join('').split('\n')).toHaveLength(3);
  });
});
