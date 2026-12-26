// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0126: the saved view CSV export job runs as app_worker, reads a
// stage's name and a form version's round and status in its own tenant, and
// stores a CSV as its output. The rollback takes the reads back and
// restores migration 0118's output types, refusing while a CSV output
// exists.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type pg from 'pg';
import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorRolledBack, withClient } from '../connect.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  committedIn,
  createTestTenant,
  insertRow,
} from '../tenants.ts';
import { addParts } from './application-fixtures.ts';

const readDown = () =>
  readFile(join(MIGRATIONS_FOLDER, '0126_grants_view_csv_export', 'down.sql'), 'utf8');

async function outputCheck(client: pg.ClientBase): Promise<string> {
  const { rows } = await client.query<{ definition: string }>(
    `SELECT pg_catalog.pg_get_constraintdef(oid) AS definition FROM pg_catalog.pg_constraint
      WHERE conrelid = 'app.file'::regclass AND conname = 'file_job_output_type'`,
  );
  return rows[0]?.definition ?? '';
}

describe('the CSV export job as app_worker', { timeout: 30_000 }, () => {
  it("reads a stage's name and a form version's round and status in its own tenant only", async () => {
    const tenant = await createTestTenant();
    const other = await createTestTenant();
    const parts = await asMigratorIn(tenant.id, (client) => addParts(client, tenant));
    await asMigratorIn(other.id, (client) => addParts(client, other));
    await asRoleIn('app_worker', tenant.id, async (client) => {
      const stages = await client.query<{ id: string; name: string }>(
        'SELECT id, name FROM grants.stage ORDER BY name',
      );
      expect(stages.rows.map(({ id }) => id).sort()).toEqual([...parts.stages].sort());
      const versions = await client.query<{ round_id: string; status: string }>(
        'SELECT round_id, status FROM grants.form_version',
      );
      expect(versions.rows).toEqual([{ round_id: parts.round, status: 'published' }]);
      await expect(client.query('SELECT position FROM grants.stage')).rejects.toThrow(
        'permission denied',
      );
    });
  });
});

describe('migration 0126 down', { timeout: 30_000 }, () => {
  it("takes the reads back and restores migration 0118's output types", async () => {
    await asMigratorRolledBack(async (client) => {
      // CSV outputs and failures other tests commit would make the down
      // refuse. TRUNCATE, which only the owner may run, empties the tables
      // whatever row-level security hides, and is rolled back with the rest.
      await client.query('TRUNCATE app.file, app.job_request CASCADE');
      const before = await outputCheck(client);
      await client.query(await readDown());
      expect(before).toContain("'text/csv'::text");
      // The PDF came later, in migration 0486.
      const later = ", 'text/csv'::text, 'application/pdf'::text";
      expect(await outputCheck(client)).toBe(before.replace(later, ''));
      const { rows } = await client.query<{ stage: boolean; version: boolean }>(
        `SELECT has_column_privilege('app_worker', 'grants.stage', 'name', 'SELECT') AS stage,
                has_column_privilege('app_worker', 'grants.form_version', 'status', 'SELECT') AS version`,
      );
      expect(rows[0]).toEqual({ stage: false, version: false });
    });
  });

  it('refuses while a CSV output exists', async () => {
    const tenant = await createTestTenant();
    const member = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
    // A job's output, committed as app_worker, which the trigger marks as one.
    await withClient('app_worker', (client) =>
      committedIn(client, tenant.id, (worker) =>
        insertRow(worker, 'app.file', {
          tenant_id: tenant.id,
          name: 'export.csv',
          content_type: 'text/csv',
          size_bytes: 10,
          created_by: member,
        }),
      ),
    );
    const down = await readDown();
    await asMigratorRolledBack(async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0126 cannot be rolled back while app.file holds a CSV made by a job',
      );
    });
  });
});
