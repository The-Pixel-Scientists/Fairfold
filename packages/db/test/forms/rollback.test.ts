// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0079's down.sql refuses, changing nothing, while any forms
// table holds a row, even one that row-level security hides from migrator.
// It runs in a transaction that is always rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorIn, asRoleIn, createTestTenant, insertRow } from '../tenants.ts';
import { addFormsParts, responseRow } from './fixtures.ts';

describe('migration 0079 down', { timeout: 30_000 }, () => {
  it("refuses while forms holds a row, even another tenant's", async () => {
    const down = await readFile(join(MIGRATIONS_FOLDER, '0079_forms_core', 'down.sql'), 'utf8');
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, (client) => addFormsParts(client, tenant));
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0079 cannot be rolled back while forms holds rows',
      );
    });
  });
});

describe('migration 0464 down', { timeout: 30_000 }, () => {
  it("refuses while a response has given up its place, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0464_forms_waiting_list', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const parts = await addFormsParts(client, tenant);
      const id = await insertRow(client, 'forms.response', responseRow(tenant, parts));
      await client.query("UPDATE forms.response SET place = 'given_up' WHERE id = $1", [id]);
    });
    await asRoleIn('migrator', other.id, async (client) => {
      // Emails another test file left queued would stop it first. This is undone with the rest.
      await client.query("DELETE FROM pgboss.job WHERE name LIKE 'forms.place_send%'");
      await expect(client.query(down)).rejects.toThrow('Migration 0464 cannot be rolled back');
    });
  });
});
