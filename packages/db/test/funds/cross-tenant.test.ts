// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every funds table (architecture rule 2). A move
// is added through its member's session, because its approval link takes the
// member from the session; every other row is added as migrator. The link to
// a task is tested with the other tools' in ../app/tasks.test.ts.

import { randomUUID } from 'node:crypto';

import { describe, it } from 'vitest';

import { committedAs } from '../app/workflow-fixtures.ts';
import { expectCrossTenantDenial, type RowFactory, type RowInserter } from '../cross-tenant.ts';
import { addPerson } from '../party/fixtures.ts';
import { addMember, insertRow } from '../tenants.ts';
import {
  addFund,
  addMoveParts,
  addStaff,
  allocationRow,
  ask,
  budgetRow,
  donorViewRow,
  entryRow,
  figureRow,
  fundChargeRow,
  fundRow,
  moveRow,
  periodRow,
  ruleRow,
  type Member,
} from './fixtures.ts';

const staff = (...[client, tenant]: Parameters<RowFactory>): Promise<string> =>
  addMember(client, tenant, ['programme_manager']);

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'funds.settings': async (client, tenant) => ({
    tenant_id: tenant.id,
    types: JSON.stringify([{ key: 'restricted' }]),
    warn_days: 30,
    updated_by: await staff(client, tenant),
  }),
  'funds.period': async (client, tenant) => periodRow(tenant, await staff(client, tenant)),
  'funds.fund': async (client, tenant) => fundRow(tenant, await staff(client, tenant)),
  'funds.fund_programme': async (client, tenant) => ({
    tenant_id: tenant.id,
    fund_id: await addFund(client, tenant, await staff(client, tenant)),
    programme_id: randomUUID(),
  }),
  'funds.budget': async (client, tenant) => {
    const member = await staff(client, tenant);
    return budgetRow(tenant, member, {
      fund: await addFund(client, tenant, member),
      period: await insertRow(client, 'funds.period', periodRow(tenant, member)),
    });
  },
  'funds.allocation': async (client, tenant) => {
    const member = await staff(client, tenant);
    return allocationRow(tenant, member, await addFund(client, tenant, member));
  },
  'funds.accounts_figure': async (client, tenant) => {
    const member = await staff(client, tenant);
    return figureRow(tenant, member, await addFund(client, tenant, member));
  },
  'funds.charge_rule': async (client, tenant) => ruleRow(tenant, await staff(client, tenant)),
  'funds.fund_charge': async (client, tenant) => {
    const member = await staff(client, tenant);
    return fundChargeRow(tenant, member, {
      fund: await addFund(client, tenant, member),
      rule: await insertRow(client, 'funds.charge_rule', ruleRow(tenant, member)),
    });
  },
  'funds.entry': async (client, tenant) => {
    const member = await staff(client, tenant);
    return entryRow(tenant, member, await addFund(client, tenant, member));
  },
  'funds.figure_left_out': async (client, tenant) => {
    const member = await staff(client, tenant);
    const fund = await addFund(client, tenant, member);
    return {
      tenant_id: tenant.id,
      figure_id: await insertRow(client, 'funds.accounts_figure', figureRow(tenant, member, fund)),
      entry_id: await insertRow(client, 'funds.entry', entryRow(tenant, member, fund)),
    };
  },
  'funds.donor_view': async (client, tenant) => {
    const member = await staff(client, tenant);
    const donor = await addPerson(client, tenant);
    const fund = await addFund(client, tenant, member, { donor_party_id: donor });
    return donorViewRow(tenant, member, { fund, donor });
  },
};

describe('funds cross-tenant denial', { timeout: 180_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );

  it('funds.budget_move', () => {
    /** Who asked for each move's approval, by the request's id. */
    const asked = new Map<string, Member>();
    const factory: RowFactory = async (_client, tenant) => {
      const member = await addStaff(tenant);
      const parts = await addMoveParts(tenant, member);
      const request = await committedAs(tenant.id, member, (client) =>
        ask(client, tenant, parts.version, member),
      );
      asked.set(request, member);
      return moveRow(tenant, member, parts, request);
    };
    const insert: RowInserter = (tenant, row) => {
      const member = asked.get(String(row['approval_request_id']));
      if (member === undefined) throw new Error('No member asked for this move.');
      return committedAs(tenant.id, member, (client) =>
        insertRow(client, 'funds.budget_move', row),
      );
    };
    return expectCrossTenantDenial('funds.budget_move', factory, insert);
  });
});
