// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A job's read of a clean file (ADR 0047) against the test database as
// app_worker, with a fake scanner and an in-memory object store. Row-level
// security and the scan state are the database's own.

import { createHash, randomUUID } from 'node:crypto';

import { createDatabase, withTenant, type Kysely } from '@pixel-scientists/db';
import { exampleDocument } from '@pixel-scientists/domain/files';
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
import { jobFiles } from './job-read.ts';

let worker: Kysely<unknown>;
let tenantA: TestTenant;
let tenantB: TestTenant;
let memberA: string;
let memberB: string;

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
  [memberA, memberB] = await Promise.all([
    asMigratorIn(tenantA.id, (client) => addMember(client, tenantA)),
    asMigratorIn(tenantB.id, (client) => addMember(client, tenantB)),
  ]);
}, 60_000);

afterAll(async () => {
  await worker.destroy();
});

const csv = Buffer.from('name,email\nAda Lovelace,ada@example.test\n');

/** A file of `tenant` in `state`, scanned under `scanVersion`, with its object stored when `stored`. */
async function file(
  tenant: TestTenant,
  member: string,
  objects: Map<string, Buffer>,
  change: { state?: string; scanVersion?: number | null; stored?: Buffer | null } = {},
): Promise<string> {
  const { state = 'clean', scanVersion = 100, stored = csv } = change;
  const id = await asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO app.file (tenant_id, name, content_type, size_bytes, created_by)
       VALUES (app.current_tenant_id(), 'People.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', $1, $2) RETURNING id`,
      [csv.length, member],
    );
    const created = rows[0]?.id ?? '';
    if (state !== 'pending') {
      await client.query(
        `UPDATE app.file SET scan_state = 'clean', sha256 = $2, storage_key = $3, scan_version = $4
          WHERE id = $1`,
        [
          created,
          createHash('sha256').update(csv).digest(),
          `clean/${tenant.id}/${created}`,
          scanVersion,
        ],
      );
    }
    if (state === 'withheld') {
      await client.query(
        "UPDATE app.file SET scan_state = 'withheld', storage_key = $2 WHERE id = $1",
        [created, `withheld/${tenant.id}/${created}`],
      );
    }
    return created;
  });
  if (stored !== null) objects.set(`clean/${tenant.id}/${id}`, stored);
  return id;
}

function reader(
  objects: Map<string, Buffer>,
  verdict: Verdict = 'clean',
  version: number | null = 100,
) {
  return jobFiles({
    storage: {
      get: (key) => {
        const found = objects.get(key);
        return Promise.resolve(found === undefined ? null : new Response(found).body);
      },
    },
    scan: () => Promise.resolve(verdict),
    version: () => Promise.resolve(version),
  });
}

async function open(tenant: TestTenant, id: string, files = reader(new Map())) {
  const stream = await withTenant(worker, trustedTenantId(tenant.id), (tx) => files.open(tx, id));
  if (stream === null) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

describe('jobFiles.open', { timeout: 30_000 }, () => {
  it('returns the bytes of a clean file of the job’s tenant', async () => {
    const objects = new Map<string, Buffer>();
    const id = await file(tenantA, memberA, objects);
    expect((await open(tenantA, id, reader(objects)))?.equals(csv)).toBe(true);
  });

  it('returns nothing for a file that is pending, withheld or has no object, or an id that is not one', async () => {
    const objects = new Map<string, Buffer>();
    const pending = await file(tenantA, memberA, objects, { state: 'pending' });
    const withheld = await file(tenantA, memberA, objects, { state: 'withheld' });
    const unstored = await file(tenantA, memberA, objects, { stored: null });
    const files = reader(objects);
    expect(await open(tenantA, pending, files)).toBeNull();
    expect(await open(tenantA, withheld, files)).toBeNull();
    expect(await open(tenantA, unstored, files)).toBeNull();
    expect(await open(tenantA, randomUUID(), files)).toBeNull();
    expect(await open(tenantA, 'not-an-id', files)).toBeNull();
  });

  it('returns nothing for bytes that no longer match the stored hash', async () => {
    const objects = new Map<string, Buffer>();
    const id = await file(tenantA, memberA, objects, {
      stored: Buffer.from('name,email\nMallory,x\n'),
    });
    expect(await open(tenantA, id, reader(objects))).toBeNull();
  });

  it('scans again only when the signatures are newer, and returns nothing unless that is clean', async () => {
    const objects = new Map<string, Buffer>();
    const old = await file(tenantA, memberA, objects, { scanVersion: 90 });
    const never = await file(tenantA, memberA, objects, { scanVersion: null });
    const current = await file(tenantA, memberA, objects, { scanVersion: 100 });
    expect((await open(tenantA, old, reader(objects, 'clean', 100)))?.equals(csv)).toBe(true);
    expect(await open(tenantA, old, reader(objects, 'infected', 100))).toBeNull();
    expect(await open(tenantA, never, reader(objects, 'error', 100))).toBeNull();
    expect(await open(tenantA, old, reader(objects, 'clean', null))).toBeNull();
    // A scanner that would match is not asked about a file scanned under the current version.
    expect((await open(tenantA, current, reader(objects, 'infected', 100)))?.equals(csv)).toBe(
      true,
    );
  });

  it('makes a document of the demo again, with nothing stored and no scanner', async () => {
    const name = 'Insurance certificate.pdf';
    const page = Buffer.from(exampleDocument(name));
    const id = await asMigratorIn(tenantA.id, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO app.file (tenant_id, name, content_type, size_bytes, created_by)
         VALUES (app.current_tenant_id(), $1, 'application/pdf', $2, $3) RETURNING id`,
        [name, page.length, memberA],
      );
      const created = rows[0]?.id ?? '';
      await client.query(
        "UPDATE app.file SET scan_state = 'clean', sha256 = $2, storage_key = $3 WHERE id = $1",
        [created, createHash('sha256').update(page).digest(), `clean/${tenantA.id}/${created}`],
      );
      return created;
    });
    const files = reader(new Map(), 'error', null);
    expect((await open(tenantA, id, files))?.equals(page)).toBe(true);
    expect(await open(tenantB, id, files)).toBeNull();
  });

  it('returns nothing for another tenant’s clean file, even when asked for by id', async () => {
    const objects = new Map<string, Buffer>();
    const mine = await file(tenantA, memberA, objects);
    const theirs = await file(tenantB, memberB, objects);
    const files = reader(objects);
    expect(await open(tenantA, theirs, files)).toBeNull();
    expect(await open(tenantB, mine, files)).toBeNull();
    expect((await open(tenantB, theirs, files))?.equals(csv)).toBe(true);
  });
});
