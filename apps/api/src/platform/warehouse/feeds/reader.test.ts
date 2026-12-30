// SPDX-License-Identifier: AGPL-3.0-or-later

import { MAX_SOURCE_ROWS } from '@pixel-scientists/domain/warehouse';
import { describe, expect, it } from 'vitest';

import { bigQueryReader } from './reader.ts';

type Answer = Record<string, unknown>;

/** A BigQuery holding one table, whose query finishes as `status` and is answered a page at a time. */
function fakeGoogle({
  dataset = 200,
  status = { state: 'DONE' },
  pages = [{}],
}: {
  dataset?: number;
  status?: Answer;
  pages?: Answer[];
}) {
  const asked: string[] = [];
  const queries: string[] = [];
  let page = 0;
  const fetcher = ((input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : input.toString();
    asked.push(url);
    const json = (code: number, body: unknown) =>
      Promise.resolve(new Response(JSON.stringify(body), { status: code }));
    if (url.includes('metadata')) return json(200, { access_token: 'tok' });
    if (url.includes('/datasets/')) return json(dataset, { location: 'europe-west2' });
    if (url.includes('/queries/')) return json(200, pages[page++]);
    const { configuration } = JSON.parse(init?.body as string) as {
      configuration: { query: { query: string } };
    };
    queries.push(configuration.query.query);
    return json(200, { jobReference: { jobId: 'job_x' }, status });
  }) as typeof fetch;
  const reader = bigQueryReader({
    target: { project: 'example-project', dataset: 'fairfold_data' },
    credential: { kind: 'hosting' },
    fetch: fetcher,
    metadataFetch: fetcher,
    idle: () => Promise.resolve(),
    now: () => new Date('2026-12-29T06:00:00Z'),
    sleep: () => Promise.resolve(),
    jobId: () => 'job_x',
  });
  return { asked, queries, reader };
}

const row = (...cells: (string | null)[]) => ({ f: cells.map((v) => ({ v })) });
const risk = { table: 'organisation_risk', columns: ['organisation_id', 'Risk_Band'] };

describe('reading a table back from BigQuery', () => {
  it('asks for the named columns as short text, and reads every page', async () => {
    const { asked, queries, reader } = fakeGoogle({
      pages: [{ rows: [row('a', 'High')], pageToken: 'next' }, { rows: [row('b', null)] }],
    });
    await expect(reader.read(risk)).resolves.toEqual([
      ['a', 'High'],
      ['b', null],
    ]);
    expect(queries).toEqual([
      'SELECT SUBSTR(CAST(`organisation_id` AS STRING), 1, 600) AS c0, ' +
        'SUBSTR(CAST(`Risk_Band` AS STRING), 1, 600) AS c1 ' +
        `FROM \`example-project.fairfold_data.organisation_risk\` LIMIT ${String(MAX_SOURCE_ROWS + 1)}`,
    ]);
    expect(asked.at(-1)).toContain('location=europe-west2');
    expect(asked.at(-1)).toContain('pageToken=next');
  });

  it('answers a table with no rows as no rows', async () => {
    await expect(fakeGoogle({}).reader.read(risk)).resolves.toEqual([]);
  });

  it('tells a missing table and a missing column from a missing dataset', async () => {
    const failed = (reason: string) =>
      fakeGoogle({ status: { state: 'DONE', errorResult: { reason } } }).reader.read(risk);
    await expect(failed('notFound')).rejects.toMatchObject({ problem: 'no_table' });
    await expect(failed('invalidQuery')).rejects.toMatchObject({ problem: 'no_column' });
    await expect(failed('accessDenied')).rejects.toMatchObject({ problem: 'not_allowed' });
    await expect(failed('backendError')).rejects.toMatchObject({ problem: 'target_failed' });
    await expect(fakeGoogle({ dataset: 404 }).reader.read(risk)).rejects.toMatchObject({
      problem: 'not_found',
    });
  });

  it('refuses more rows than a source may have, rather than use some of them', async () => {
    const rows = Array.from({ length: MAX_SOURCE_ROWS + 1 }, () => row('a', 'High'));
    await expect(fakeGoogle({ pages: [{ rows }] }).reader.read(risk)).rejects.toMatchObject({
      problem: 'too_many',
    });
  });

  it('never puts a name in a query that could end its quoting', async () => {
    const { queries, reader } = fakeGoogle({});
    await expect(reader.read({ ...risk, table: 'x` WHERE 1=1 --' })).rejects.toThrow(
      'not a safe identifier',
    );
    expect(queries).toEqual([]);
  });
});
