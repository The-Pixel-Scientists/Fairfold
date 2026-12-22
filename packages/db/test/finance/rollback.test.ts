// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The down scripts of migrations 0143, 0144, 0404 and 0405 refuse, changing nothing,
// while a finance table holds a row, even one that row-level security hides
// from migrator. Each runs in a transaction that is always rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { addMember, asMigratorIn, asRoleIn, createTestTenant, insertRow } from '../tenants.ts';
import { addPayee, addRequest, addStaff } from './fixtures.ts';
import { addOwed, linkRow } from './owed-fixtures.ts';

describe('migrations 0143 and 0144 down', { timeout: 30_000 }, () => {
  it("refuse while finance holds a row, even another tenant's", async () => {
    const down = (folder: string) => readFile(join(MIGRATIONS_FOLDER, folder, 'down.sql'), 'utf8');
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await addRequest(tenant, await addPayee(tenant), await addStaff(tenant));
    await asRoleIn('migrator', other.id, async (client) => {
      await client.query('SAVEPOINT first');
      await expect(client.query(await down('0144_finance_payment_runs'))).rejects.toThrow(
        'Migration 0144 cannot be rolled back while payment requests or runs exist',
      );
      await client.query('ROLLBACK TO SAVEPOINT first');
      await expect(client.query(await down('0143_finance_bank_details'))).rejects.toThrow(
        'Migration 0143 cannot be rolled back while finance holds rows',
      );
    });
  });
});

describe('migrations 0404 and 0405 down', { timeout: 30_000 }, () => {
  it("refuse while their tables hold a row, even another tenant's", async () => {
    const down = (folder: string) => readFile(join(MIGRATIONS_FOLDER, folder, 'down.sql'), 'utf8');
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const member = await addMember(client, tenant, ['programme_manager']);
      await addOwed(client, tenant, member);
      await insertRow(client, 'finance.accounts_link', linkRow(tenant, member));
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await client.query('SAVEPOINT first');
      await expect(client.query(await down('0405_finance_accounts_link'))).rejects.toThrow(
        'Migration 0405 cannot be rolled back while its tables hold rows',
      );
      await client.query('ROLLBACK TO SAVEPOINT first');
      await expect(client.query(await down('0404_finance_money_owed'))).rejects.toThrow(
        'Migration 0404 cannot be rolled back while its tables hold rows',
      );
    });
  });
});
