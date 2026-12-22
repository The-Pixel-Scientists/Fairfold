// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0460's down.sql refuses, changing nothing, while any funds
// table holds a row, even one that row-level security hides from migrator.
// It runs in a transaction that is always rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { addMember, asMigratorIn, asRoleIn, createTestTenant } from '../tenants.ts';
import { addFund } from './fixtures.ts';

describe('migration 0460 down', { timeout: 30_000 }, () => {
  it("refuses while funds holds a row, even another tenant's", async () => {
    const down = await readFile(join(MIGRATIONS_FOLDER, '0460_funds_core', 'down.sql'), 'utf8');
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) =>
      addFund(client, tenant, await addMember(client, tenant, ['programme_manager'])),
    );
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0460 cannot be rolled back while funds holds rows',
      );
    });
  });
});
