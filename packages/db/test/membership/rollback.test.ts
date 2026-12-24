// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migrations 0448's to 0451's down.sql refuse, changing nothing, while a
// table of theirs holds a row, even one that row-level security hides from
// migrator. Each runs in a transaction that is always rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorIn, asRoleIn, createTestTenant, insertRow } from '../tenants.ts';
import { addMemberParts, rows } from './fixtures.ts';

describe('the membership migrations down', { timeout: 30_000 }, () => {
  it.each([
    ['0451_membership_functions', '0451'],
    ['0450_membership_events', '0450'],
    ['0449_membership_money', '0449'],
    ['0448_membership_core', '0448'],
  ])("%s refuses while it holds a row, even another tenant's", async (folder, number) => {
    const down = await readFile(join(MIGRATIONS_FOLDER, folder, 'down.sql'), 'utf8');
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const parts = await addMemberParts(client, tenant);
      for (const table of ['term', 'directory_entry'] as const) {
        await insertRow(client, `membership.${table}`, rows[table](tenant, parts));
      }
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        `Migration ${number} cannot be rolled back while membership holds rows`,
      );
    });
  });
});
