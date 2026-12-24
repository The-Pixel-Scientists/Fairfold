// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every dca table (architecture rule 2). An ask for
// approval is added through its member's session, because its approval link
// takes the member from the session; every other row is added as migrator.
// The link to a task is tested with the other tools' in ../app/tasks.test.ts.

import type pg from 'pg';
import { describe, it } from 'vitest';

import { committedAs } from '../app/workflow-fixtures.ts';
import { expectCrossTenantDenial, type RowFactory, type RowInserter } from '../cross-tenant.ts';
import { addFile } from '../grants/application-fixtures.ts';
import { addOrganisation } from '../party/fixtures.ts';
import { addMember, insertRow, type Row, type TestTenant } from '../tenants.ts';
import {
  addProject,
  addPurchaseParts,
  addStaff,
  approvalRow,
  ask,
  contractPaymentRow,
  contractRow,
  costRow,
  milestoneRow,
  projectRow,
  purchaseRow,
  quoteRow,
  sharedCostRow,
  supportRow,
  type Member,
} from './fixtures.ts';

const staff = (client: pg.ClientBase, tenant: TestTenant): Promise<string> =>
  addMember(client, tenant, ['programme_manager']);

/** A row under a project of its own. */
const under =
  (row: (tenant: TestTenant, member: string, project: string) => Row): RowFactory =>
  async (client, tenant) => {
    const member = await staff(client, tenant);
    return row(tenant, member, await addProject(client, tenant, member));
  };

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'dca.settings': async (client, tenant) => ({
    tenant_id: tenant.id,
    words: JSON.stringify({ kinds: [] }),
    buying_rules: JSON.stringify([{ fromMinor: 0 }]),
    warn_days: 30,
    updated_by: await staff(client, tenant),
  }),
  'dca.project': async (client, tenant) => projectRow(tenant, await staff(client, tenant)),
  'dca.milestone': under(milestoneRow),
  'dca.team_member': under((tenant, member, project) => ({
    tenant_id: tenant.id,
    project_id: project,
    membership_id: member,
    role_key: 'delivery',
    created_by: member,
  })),
  'dca.partner': async (client, tenant) => {
    const member = await staff(client, tenant);
    return {
      tenant_id: tenant.id,
      project_id: await addProject(client, tenant, member),
      party_id: await addOrganisation(client, tenant),
      role_key: 'delivery',
      created_by: member,
    };
  },
  'dca.budget_line': under((tenant, member, project) => ({
    tenant_id: tenant.id,
    project_id: project,
    category_key: 'staff',
    amount_minor: 1_000_000,
    position: 0,
    created_by: member,
  })),
  'dca.cost': under(costRow),
  'dca.purchase': under(purchaseRow),
  'dca.quote': async (client, tenant) => {
    const member = await staff(client, tenant);
    const project = await addProject(client, tenant, member);
    return quoteRow(tenant, member, {
      purchase: await insertRow(client, 'dca.purchase', purchaseRow(tenant, member, project)),
      supplier: await addOrganisation(client, tenant),
    });
  },
  'dca.contract': async (client, tenant) => {
    const member = await staff(client, tenant);
    return contractRow(tenant, member, {
      project: await addProject(client, tenant, member),
      supplier: await addOrganisation(client, tenant),
    });
  },
  'dca.contract_payment': async (client, tenant) => {
    const member = await staff(client, tenant);
    const contract = contractRow(tenant, member, {
      project: await addProject(client, tenant, member),
      supplier: await addOrganisation(client, tenant),
    });
    return contractPaymentRow(tenant, member, await insertRow(client, 'dca.contract', contract));
  },
  'dca.document': async (client, tenant) => {
    const member = await staff(client, tenant);
    return {
      tenant_id: tenant.id,
      project_id: await addProject(client, tenant, member),
      file_id: await addFile(client, tenant, member),
      title: 'Synthetic document',
      created_by: member,
    };
  },
  'dca.support': async (client, tenant) =>
    supportRow(tenant, await staff(client, tenant), await addOrganisation(client, tenant)),
  'dca.shared_cost': async (client, tenant) => sharedCostRow(tenant, await staff(client, tenant)),
};

describe('dca cross-tenant denial', { timeout: 180_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );

  it('dca.purchase_approval', () => {
    /** Who asked for each approval, by the request's id. */
    const asked = new Map<string, Member>();
    const factory: RowFactory = async (_client, tenant) => {
      const member = await addStaff(tenant);
      const parts = await addPurchaseParts(tenant, member);
      const request = await committedAs(tenant.id, member, (client) =>
        ask(client, tenant, parts.version, member),
      );
      asked.set(request, member);
      return approvalRow(tenant, member, parts, request);
    };
    const insert: RowInserter = (tenant, row) => {
      const member = asked.get(String(row['approval_request_id']));
      if (member === undefined) throw new Error('No member asked for this approval.');
      return committedAs(tenant.id, member, (client) =>
        insertRow(client, 'dca.purchase_approval', row),
      );
    };
    return expectCrossTenantDenial('dca.purchase_approval', factory, insert);
  });
});
