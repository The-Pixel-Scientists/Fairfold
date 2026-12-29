// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The down scripts of migrations 0409 and 0500 refuse, changing nothing,
// while a funds table holds what they would lose, even a row that row-level
// security hides from migrator. Each runs in a transaction that is always
// rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { addMember, asMigratorIn, asRoleIn, createTestTenant, insertRow } from '../tenants.ts';
import { addFund, figureRow } from './fixtures.ts';

describe('migration 0409 down', { timeout: 30_000 }, () => {
  it("refuses while funds holds a row, even another tenant's", async () => {
    const down = await readFile(join(MIGRATIONS_FOLDER, '0409_funds_core', 'down.sql'), 'utf8');
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) =>
      addFund(client, tenant, await addMember(client, tenant, ['programme_manager'])),
    );
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0409 cannot be rolled back while funds holds rows',
      );
    });
  });
});

describe('migration 0500 down', { timeout: 30_000 }, () => {
  it("refuses while a fund has a figure from the accounts, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0500_funds_accounts_figure', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const member = await addMember(client, tenant, ['programme_manager']);
      const fund = await addFund(client, tenant, member);
      await insertRow(client, 'funds.accounts_figure', figureRow(tenant, member, fund));
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0500 cannot be rolled back while funds holds figures from the accounts',
      );
    });
  });
});
