// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A job's output file (ADR 0047, migration 0118) against the test database as
// app_worker, with a fake scanner and an in-memory object store. The row,
// the job-output mark and the verdict rules are the database's own: another
// tenant cannot see the output, and a file the scanner does not pass leaves no
// object and no row.

import { createHash } from 'node:crypto';

import { createDatabase, withTenant, type Kysely } from '@pixel-scientists/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { trustedTenantId } from '../../../../../packages/db/src/tenant-context.ts';
import { connectionSettings } from '../../../../../packages/db/test/connect.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import type { Verdict } from './clamd.ts';
import { jobOutputs, type JobOutput } from './job-output.ts';

let worker: Kysely<unknown>;
let tenantA: TestTenant;
let tenantB: TestTenant;
let memberA: string;

beforeAll(async () => {
  const creds = connectionSettings('app_worker');
  worker = createDatabase<unknown>({
    host: creds.host,
    port: creds.port,
    database: creds.database,
    role: 'app_worker',
    password: creds.password,
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  [tenantA, tenantB] = await Promise.all([createTestTenant(), createTestTenant()]);
  memberA = await asMigratorIn(tenantA.id, (client) => addMember(client, tenantA));
}, 60_000);

afterAll(async () => {
  await worker.destroy();
});

const bytes = Buffer.from('{"grants":[]}');
const output = (change: Partial<JobOutput> = {}): JobOutput => ({
  name: '360giving-grants.json',
  contentType: 'application/json',
  bytes,
  createdBy: memberA,
  ...change,
});

function outputs(verdict: Verdict = 'clean', scannerOff = false) {
  const objects = new Map<string, Uint8Array>();
  const store = jobOutputs({
    storage: {
      put: (key, put) => {
        objects.set(key, put);
        return Promise.resolve();
      },
    },
    scan: () => Promise.resolve(verdict),
    version: () => Promise.resolve(scannerOff ? null : 100),
    scannerOff,
  });
  return { store, objects };
}

const keep = (tenant: TestTenant, store: ReturnType<typeof outputs>['store'], put = output()) =>
  withTenant(worker, trustedTenantId(tenant.id), (tx) => store.store(tx, put));

const rowsIn = (tenant: TestTenant, text: string, values: unknown[] = []) =>
  asMigratorIn(
    tenant.id,
    async (client) => (await client.query<Record<string, unknown>>(text, values)).rows,
  );

describe('jobOutputs.store', { timeout: 30_000 }, () => {
  it('stores a clean output, records it clean with its hash and key, and marks it a job output', async () => {
    const { store, objects } = outputs();
    const id = await keep(tenantA, store);

    const key = `clean/${tenantA.id}/${id}`;
    expect(objects.get(key)).toEqual(bytes);
    expect(
      await rowsIn(
        tenantA,
        `SELECT job_output, scan_state, content_type, size_bytes::int AS size, storage_key,
                sha256 = $2 AS hashed, scan_version, created_by, linked_at
           FROM app.file WHERE id = $1`,
        [id, createHash('sha256').update(bytes).digest()],
      ),
    ).toEqual([
      {
        job_output: true,
        scan_state: 'clean',
        content_type: 'application/json',
        size: bytes.length,
        storage_key: key,
        hashed: true,
        scan_version: 100,
        created_by: memberA,
        linked_at: null,
      },
    ]);
  });

  it('leaves no object, and throws, for a file the scanner does not pass', async () => {
    for (const verdict of ['infected', 'error'] as const) {
      const { store, objects } = outputs(verdict);
      await expect(keep(tenantA, store)).rejects.toThrow('The output was not scanned clean.');
      expect(objects.size).toBe(0);
    }
    expect(await rowsIn(tenantA, "SELECT id FROM app.file WHERE scan_state <> 'clean'")).toEqual(
      [],
    );
  });

  it('keeps what the job wrote where the operator runs no scanner, as never scanned', async () => {
    const { store, objects } = outputs('error', true);
    const id = await keep(tenantA, store);
    expect(objects.get(`clean/${tenantA.id}/${id}`)).toEqual(bytes);
    expect(
      await rowsIn(tenantA, 'SELECT scan_state, scan_version FROM app.file WHERE id = $1', [id]),
    ).toEqual([{ scan_state: 'clean', scan_version: null }]);
  });

  it('refuses a name, a size or a member that is not valid before any row exists', async () => {
    const { store, objects } = outputs();
    const before = await rowsIn(tenantA, 'SELECT id FROM app.file');
    for (const bad of [
      output({ name: '   ' }),
      output({ createdBy: 'not-an-id' }),
      output({ bytes: new Uint8Array(10 * 1024 * 1024 + 1) }),
    ]) {
      await expect(keep(tenantA, store, bad)).rejects.toThrow(
        'The output is not a file that can be stored.',
      );
    }
    expect(objects.size).toBe(0);
    expect(await rowsIn(tenantA, 'SELECT id FROM app.file')).toEqual(before);
  });

  it('keeps an output in its own tenant, and refuses a member of another', async () => {
    const { store } = outputs();
    const id = await keep(tenantA, store);

    expect(await rowsIn(tenantB, 'SELECT id FROM app.file WHERE id = $1', [id])).toEqual([]);
    await expect(keep(tenantB, store, output({ createdBy: memberA }))).rejects.toThrow();
    expect(await rowsIn(tenantB, 'SELECT id FROM app.file')).toEqual([]);
  });

  it('takes JSON or plain text only, as the database allows a job to store', async () => {
    const { store } = outputs();
    const text = await keep(
      tenantA,
      store,
      output({ name: 'note.txt', contentType: 'text/plain' }),
    );
    expect(
      await rowsIn(tenantA, 'SELECT content_type FROM app.file WHERE id = $1', [text]),
    ).toEqual([{ content_type: 'text/plain' }]);
  });
});
