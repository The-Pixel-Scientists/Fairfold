// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The job request payload holds the request's id alone, mostSensitive()
// classes an output by its most sensitive field, never low for a field it
// does not know, and expireJobRequest() passes only an id to the database.

import { randomUUID } from 'node:crypto';

import { payloadLeafProblems } from '@pixel-scientists/domain/events';
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type QueryResult,
} from 'kysely';
import { describe, expect, it } from 'vitest';

import { expireJobRequest, jobRequestPayload, mostSensitive } from './job-request.ts';
import { defineQueue } from './jobs/queue.ts';

describe('jobRequestPayload', () => {
  it('has only id leaves, and a queue may carry it', () => {
    expect(payloadLeafProblems(jobRequestPayload)).toEqual([]);
    expect(defineQueue('test_job_request_payload', 'tenant', jobRequestPayload).name).toBe(
      'test_job_request_payload',
    );
  });

  it('accepts the request id and refuses any other key', () => {
    const jobRequest = randomUUID();
    expect(jobRequestPayload.parse({ jobRequest })).toEqual({ jobRequest });
    for (const extra of [{ partyId: randomUUID() }, { filters: {} }, { fieldIds: [] }]) {
      expect(jobRequestPayload.safeParse({ jobRequest, ...extra }).success).toBe(false);
    }
    expect(jobRequestPayload.safeParse({ jobRequest: 'Ada Lovelace' }).success).toBe(false);
  });
});

describe('mostSensitive', () => {
  it('takes the most sensitive column', () => {
    expect(mostSensitive(['app.tenant.name'])).toBe('public');
    expect(mostSensitive(['app.tenant.name', 'app.membership.roles'])).toBe('internal');
    expect(mostSensitive(['app.membership.roles', 'app.file.name'])).toBe('personal');
    expect(mostSensitive(['app.file.name', 'grants.application.answers'])).toBe('special_category');
  });

  it("takes a form answer's class from its form version, or the highest if not given", () => {
    expect(mostSensitive(['app.tenant.name', 'f_budget'], { f_budget: 'internal' })).toBe(
      'internal',
    );
    expect(mostSensitive(['app.tenant.name', 'f_budget'])).toBe('special_category');
  });

  it('throws for an unknown field and an empty list, rather than classing low', () => {
    for (const fieldId of ['app.tenant.nickname', 'app.nothing.id', 'name', 'f_', 'F_X']) {
      expect(() => mostSensitive(['app.tenant.name', fieldId]), fieldId).toThrow(
        'is not in the classification map',
      );
    }
    expect(() => mostSensitive([])).toThrow('at least one field');
  });
});

/** A transaction with no server behind it, which records each query and answers it with `rows`. */
async function recording(rows: readonly unknown[]) {
  const queries: CompiledQuery[] = [];
  function executeQuery<R>(query: CompiledQuery): Promise<QueryResult<R>> {
    queries.push(query);
    return Promise.resolve({ rows: rows as R[] });
  }
  const connection: DatabaseConnection = {
    executeQuery,
    streamQuery: () => {
      throw new Error('Nothing is streamed.');
    },
  };
  class Recording extends DummyDriver {
    override acquireConnection(): Promise<DatabaseConnection> {
      return Promise.resolve(connection);
    }
  }
  const db = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new Recording(),
      createIntrospector: (kysely) => new PostgresIntrospector(kysely),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
  return { trx: await db.startTransaction().execute(), queries };
}

describe('expireJobRequest', () => {
  it('refuses a value that is not an id before any query', async () => {
    const { trx, queries } = await recording([]);
    await expect(expireJobRequest(trx, 'Ada Lovelace')).rejects.toThrow('not an id');
    expect(queries).toEqual([]);
  });

  it("passes the id as a parameter, and returns the output's storage key or null", async () => {
    const id = randomUUID();
    const key = `clean/${randomUUID()}/${randomUUID()}`;
    const stored = await recording([{ storage_key: key }]);
    expect(await expireJobRequest(stored.trx, id)).toBe(key);
    expect(stored.queries.map(({ sql, parameters }) => [sql.trim(), parameters])).toEqual([
      ['SELECT app.expire_job_request($1) AS storage_key', [id]],
    ]);
    expect(await expireJobRequest((await recording([{ storage_key: null }])).trx, id)).toBeNull();
  });
});
