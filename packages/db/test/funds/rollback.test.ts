// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The down scripts of migrations 0409, 0500, 0563 and 0591 refuse, changing nothing,
// while a funds table holds what they would lose, even a row that row-level
// security hides from migrator. Each runs in a transaction that is always
// rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type pg from 'pg';
import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  setTestTenant,
  type TestTenant,
} from '../tenants.ts';
import {
  addFund,
  donorViewRow,
  entryRow,
  figureRow,
  fundChargeRow,
  fundRow,
  ruleRow,
} from './fixtures.ts';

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

describe('migration 0563 down', { timeout: 60_000 }, () => {
  type Adds = (client: pg.ClientBase, tenant: TestTenant, member: string) => Promise<unknown>;

  /** One row for each thing the rollback would lose, with only what that row needs. */
  const held: Readonly<Record<string, Adds>> = {
    'a rule for charges': (client, tenant, member) =>
      insertRow(client, 'funds.charge_rule', ruleRow(tenant, member)),
    'a fund that is charged': async (client, tenant, member) =>
      insertRow(
        client,
        'funds.fund_charge',
        fundChargeRow(tenant, member, {
          fund: await addFund(client, tenant, member),
          rule: await insertRow(client, 'funds.charge_rule', ruleRow(tenant, member)),
        }),
      ),
    'an entry': async (client, tenant, member) =>
      insertRow(
        client,
        'funds.entry',
        entryRow(tenant, member, await addFund(client, tenant, member)),
      ),
    'what a donor said': async (client, tenant, member) =>
      insertRow(
        client,
        'funds.donor_view',
        donorViewRow(tenant, member, {
          fund: await addFund(client, tenant, member),
          donor: await addPerson(client, tenant),
        }),
      ),
    'a figure with its capital': async (client, tenant, member) =>
      insertRow(
        client,
        'funds.accounts_figure',
        // Nothing is capital, which is still something a member said.
        figureRow(tenant, member, await addFund(client, tenant, member), { capital_minor: 0 }),
      ),
    'a fund that keeps capital': (client, tenant, member) =>
      insertRow(client, 'funds.fund', fundRow(tenant, member, { keeps_capital: true })),
    'a fund whose donor is asked': (client, tenant, member) =>
      insertRow(client, 'funds.fund', fundRow(tenant, member, { ask_donor: true })),
  };

  it.each(Object.entries(held))('refuses while funds holds %s', async (_, add) => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0563_funds_held_for_donors', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asRoleIn('migrator', tenant.id, async (client) => {
      // The other tests' rows go first, so that this one row is what it refuses for.
      await client.query(
        `TRUNCATE funds.settings, funds.period, funds.fund, funds.fund_programme, funds.budget,
                  funds.allocation, funds.budget_move, funds.fund_task, funds.accounts_figure,
                  funds.charge_rule, funds.fund_charge, funds.entry, funds.figure_left_out,
                  funds.donor_view`,
      );
      await add(client, tenant, await addMember(client, tenant, ['programme_manager']));
      // Row-level security hides the row from here on.
      await setTestTenant(client, other.id);
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0563 cannot be rolled back while funds holds charges, entries, capital or what donors said',
      );
    });
  });
});

describe('migration 0591 down', { timeout: 60_000 }, () => {
  it('refuses while a fund has a day its gifts began to add to the capital', async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0591_funds_gifts_to_capital_from', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asRoleIn('migrator', tenant.id, async (client) => {
      const member = await addMember(client, tenant, ['programme_manager']);
      await insertRow(
        client,
        'funds.fund',
        fundRow(tenant, member, {
          keeps_capital: true,
          gifts_to_capital: true,
          gifts_to_capital_changed_on: ['2026-06-01'],
        }),
      );
      await setTestTenant(client, other.id);
      await expect(client.query(down)).rejects.toThrow('Migration 0591 cannot be rolled back');
    });
  });
});
