// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0124: an upload may be a CSV file (and, since migration 0126, so
// may a job's output), and the rollback restores migration 0118's type check exactly,
// refusing while any CSV upload exists, even one that row-level security
// hides from migrator.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type pg from 'pg';
import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorRolledBack } from '../connect.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  setTestTenant,
  type Row,
  type TestTenant,
} from '../tenants.ts';

const readDown = () =>
  readFile(join(MIGRATIONS_FOLDER, '0124_app_file_csv_upload', 'down.sql'), 'utf8');

const csvRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: 'Synthetic organisations.csv',
  content_type: 'text/csv',
  size_bytes: 512,
  created_by: member,
  ...change,
});

async function tenantWithMember(): Promise<{ tenant: TestTenant; member: string }> {
  const tenant = await createTestTenant();
  const member = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
  return { tenant, member };
}

/** The SQLSTATE, or ok, of inserting `row` into app.file on `client`, undone. */
function insertOutcome(client: pg.ClientBase, row: Row): Promise<string> {
  const { text, values } = insertStatement(client, 'app.file', row);
  return outcome(client, text, values);
}

async function typeCheck(client: pg.ClientBase): Promise<string> {
  const { rows } = await client.query<{ definition: string }>(
    `SELECT pg_catalog.pg_get_constraintdef(oid) AS definition FROM pg_catalog.pg_constraint
      WHERE conrelid = 'app.file'::regclass AND conname = 'file_content_type_check'`,
  );
  return rows[0]?.definition ?? '';
}

describe('a CSV file in app.file', { timeout: 30_000 }, () => {
  it("is accepted as an upload in app_api's own tenant only", async () => {
    const { tenant, member } = await tenantWithMember();
    const other = await createTestTenant();
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await insertOutcome(client, csvRow(tenant, member))).toBe('ok');
      expect(await insertOutcome(client, csvRow(other, member))).toBe('42501');
      expect(
        await insertOutcome(client, csvRow(tenant, member, { content_type: 'text/plain' })),
      ).toBe('23514');
    });
  });

  it("is accepted as a job's output since migration 0126, a PDF since 0486, and a web page never", async () => {
    const { tenant, member } = await tenantWithMember();
    await asRoleIn('app_worker', tenant.id, async (client) => {
      expect(await insertOutcome(client, csvRow(tenant, member))).toBe('ok');
      expect(
        await insertOutcome(
          client,
          csvRow(tenant, member, { name: 'pack.pdf', content_type: 'application/pdf' }),
        ),
      ).toBe('ok');
      expect(
        await insertOutcome(
          client,
          csvRow(tenant, member, { name: 'pack.html', content_type: 'text/html' }),
        ),
      ).toBe('23514');
      expect(
        await insertOutcome(
          client,
          csvRow(tenant, member, { name: 'grants.json', content_type: 'application/json' }),
        ),
      ).toBe('ok');
    });
  });
});

describe('migration 0124 down', { timeout: 30_000 }, () => {
  it("restores migration 0118's check exactly, which refuses a CSV upload", async () => {
    const { tenant, member } = await tenantWithMember();
    await asMigratorRolledBack(async (client) => {
      // CSV uploads other tests commit would make the down refuse. TRUNCATE,
      // which only the owner may run, empties app.file whatever row-level
      // security hides, and is rolled back with the rest.
      await client.query('TRUNCATE app.file CASCADE');
      const before = await typeCheck(client);
      await client.query(await readDown());
      expect(before).toContain(", 'text/csv'::text");
      expect(await typeCheck(client)).toBe(before.replace(", 'text/csv'::text", ''));

      await setTestTenant(client, tenant.id);
      expect(await insertOutcome(client, csvRow(tenant, member))).toBe('23514');
    });
  });

  it("refuses while a CSV upload exists, even another tenant's", async () => {
    const { tenant, member } = await tenantWithMember();
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.file', csvRow(tenant, member)),
    );
    const other = await createTestTenant();
    const down = await readDown();
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0124 cannot be rolled back while app.file holds a CSV upload',
      );
    });
  });
});
