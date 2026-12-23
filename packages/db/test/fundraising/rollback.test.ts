// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0427's down.sql refuses, changing nothing, while any fundraising
// table holds a row, even one that row-level security hides from migrator.
// It runs in a transaction that is always rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { addMember, asMigratorIn, asRoleIn, createTestTenant } from '../tenants.ts';
import { addAsk } from './fixtures.ts';

describe('migration 0427 down', { timeout: 30_000 }, () => {
  it("refuses while fundraising holds a row, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0427_fundraising_core', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) =>
      addAsk(client, tenant, await addMember(client, tenant, ['programme_manager'])),
    );
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0427 cannot be rolled back while fundraising holds rows',
      );
    });
  });
});
