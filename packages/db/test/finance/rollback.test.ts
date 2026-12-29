// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The down scripts of migrations 0143, 0144, 0423, 0424, 0460, 0501, 0502 and 0503 refuse,
// changing nothing, while a finance table holds a row, even one that row-level security hides
// from migrator. Each runs in a transaction that is always rolled back.

import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { addMember, asMigratorIn, asRoleIn, createTestTenant, insertRow } from '../tenants.ts';
import { addPayee, addRequest, addStaff } from './fixtures.ts';
import { addOwed, fileLinkRow, linkRow, recordRow } from './owed-fixtures.ts';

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

describe('migrations 0423 and 0424 down', { timeout: 30_000 }, () => {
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
      await expect(client.query(await down('0424_finance_accounts_link'))).rejects.toThrow(
        'Migration 0424 cannot be rolled back while its tables hold rows',
      );
      await client.query('ROLLBACK TO SAVEPOINT first');
      await expect(client.query(await down('0423_finance_money_owed'))).rejects.toThrow(
        'Migration 0423 cannot be rolled back while its tables hold rows',
      );
    });
  });
});

describe('migration 0460 down', { timeout: 30_000 }, () => {
  const down = () =>
    readFile(join(MIGRATIONS_FOLDER, '0460_finance_accounts_file', 'down.sql'), 'utf8');

  it("refuses while a link is to a file, even another tenant's", async () => {
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const member = await addMember(client, tenant, ['programme_manager']);
      await insertRow(client, 'finance.accounts_link', fileLinkRow(tenant, member));
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(await down())).rejects.toThrow(
        'Migration 0460 cannot be rolled back while a link is to a file',
      );
    });
  });
});

describe('migration 0501 down', { timeout: 30_000 }, () => {
  it("refuses while a link sends income, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0501_finance_accounts_income', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const member = await addMember(client, tenant, ['programme_manager']);
      await insertRow(
        client,
        'finance.accounts_link',
        linkRow(tenant, member, { sends: ['income'] }),
      );
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0501 cannot be rolled back while a link sends income',
      );
    });
  });
});

describe('migration 0502 down', { timeout: 30_000 }, () => {
  it("refuses while income was put right, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0502_finance_accounts_put_right_to', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const member = await addMember(client, tenant, ['programme_manager']);
      const link = await insertRow(client, 'finance.accounts_link', linkRow(tenant, member));
      await insertRow(client, 'finance.accounts_record', {
        ...recordRow(tenant, member, link, randomUUID()),
        party_id: null,
        payer_name: 'Donations',
        kind: 'income',
        status: 'sent',
        sent_at: new Date(),
        external_id: 'x',
        put_right_at: new Date(),
        put_right_by: member,
        put_right_for: 'changed_here',
        put_right_to: 'GBP 2026-06-01 []',
      });
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0502 cannot be rolled back while a record of income was put right',
      );
    });
  });
});

describe('migration 0503 down', { timeout: 30_000 }, () => {
  it("refuses while there is a link to QuickBooks, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0503_finance_accounts_sign_in', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const member = await addMember(client, tenant, ['programme_manager']);
      await insertRow(
        client,
        'finance.accounts_link',
        linkRow(tenant, member, {
          package: 'quickbooks',
          account_name: 'SYNTHETICCLIENTID',
          sealed_secret: randomBytes(60),
          key_version: 1,
        }),
      );
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0503 cannot be rolled back while there is a link to Sage Intacct or QuickBooks Online',
      );
    });
  });
});
