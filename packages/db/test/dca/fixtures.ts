// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the dca tests (migration 0444), with plainly synthetic
// values. Rows are added as migrator with the tenant set, except an ask for
// approval, whose approval link takes the member from the session.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';

import {
  addSessionMember,
  committedAs,
  type Member,
  type SessionOptions,
} from '../app/workflow-fixtures.ts';
import { addOrganisation } from '../party/fixtures.ts';
import { asMigratorIn, insertRow, type Row, type TestTenant } from '../tenants.ts';

export type { Member };

const by = (member: string) => ({ created_by: member, updated_by: member });

const reference = () => `T-${randomUUID().slice(0, 18)}`;

export const addStaff = (tenant: TestTenant, options: SessionOptions = {}): Promise<Member> =>
  asMigratorIn(tenant.id, (client) => addSessionMember(client, tenant, options));

export const projectRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  reference: reference(),
  name: `Synthetic project ${randomUUID()}`,
  kind_key: 'service',
  stage_key: 'under_way',
  currency: 'GBP',
  ...by(member),
  ...change,
});

export const addProject = (
  client: pg.ClientBase,
  tenant: TestTenant,
  member: string,
  change?: Row,
) => insertRow(client, 'dca.project', projectRow(tenant, member, change));

export const milestoneRow = (
  tenant: TestTenant,
  member: string,
  project: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  project_id: project,
  name: 'Synthetic milestone',
  due_on: '2026-06-30',
  ...by(member),
  ...change,
});

export const costRow = (
  tenant: TestTenant,
  member: string,
  project: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  project_id: project,
  category_key: 'staff',
  description: 'Synthetic cost',
  spent_on: '2026-05-31',
  amount_minor: 120_000,
  created_by: member,
  ...change,
});

export const purchaseRow = (
  tenant: TestTenant,
  member: string,
  project: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  project_id: project,
  title: 'Synthetic purchase',
  category_key: 'equipment',
  estimate_minor: 900_000,
  ...by(member),
  ...change,
});

export const quoteRow = (
  tenant: TestTenant,
  member: string,
  parts: { purchase: string; supplier: string },
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  purchase_id: parts.purchase,
  supplier_party_id: parts.supplier,
  amount_minor: 850_000,
  received_on: '2026-05-01',
  created_by: member,
  ...change,
});

export const contractRow = (
  tenant: TestTenant,
  member: string,
  parts: { project: string; supplier: string },
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  project_id: parts.project,
  supplier_party_id: parts.supplier,
  reference: reference(),
  title: 'Synthetic contract',
  category_key: 'equipment',
  value_minor: 850_000,
  currency: 'GBP',
  starts_on: '2026-06-01',
  ends_on: '2027-05-31',
  ...by(member),
  ...change,
});

export const contractPaymentRow = (
  tenant: TestTenant,
  member: string,
  contract: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  contract_id: contract,
  due_on: '2026-07-01',
  amount_minor: 250_000,
  ...by(member),
  ...change,
});

export const supportRow = (
  tenant: TestTenant,
  member: string,
  grantee: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  grantee_party_id: grantee,
  kind_key: 'advice',
  given_on: '2026-05-01',
  given_by: member,
  note: 'Synthetic note of help given.',
  ...by(member),
  ...change,
});

export const sharedCostRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic shared cost ${randomUUID()}`,
  year_starts_on: '2026-04-01',
  amount_minor: 4_000_000,
  currency: 'GBP',
  basis: 'all',
  ...by(member),
  ...change,
});

export const PURCHASE = { key: 'dca.purchase', step: 'approve_purchase' } as const;

/** The shipped workflow with one approver, as the server stores it, or the one the tenant has. */
export async function addWorkflow(tenant: TestTenant, author: Member): Promise<string> {
  const { rows } = await asMigratorIn(tenant.id, (client) =>
    client.query<{ id: string }>(
      `SELECT v.id FROM app.workflow_definition d
         JOIN app.workflow_definition_version v ON v.definition_id = d.id
        WHERE d.key = $1`,
      [PURCHASE.key],
    ),
  );
  if (rows[0] !== undefined) return rows[0].id;
  return committedAs(tenant.id, author, async (client) => {
    const definition = await insertRow(client, 'app.workflow_definition', {
      tenant_id: tenant.id,
      key: PURCHASE.key,
      created_by: author.id,
    });
    return insertRow(client, 'app.workflow_definition_version', {
      tenant_id: tenant.id,
      definition_id: definition,
      version: 1,
      document: {
        key: PURCHASE.key,
        version: 1,
        sensitiveRead: false,
        states: [
          { id: 'waiting', label: 'Waiting' },
          { id: 'approved', label: 'Approved', terminal: true },
        ],
        initial: 'waiting',
        transitions: [
          {
            from: 'waiting',
            to: 'approved',
            label: 'Approve',
            permission: 'dca.purchases.approve',
            approval: PURCHASE.step,
          },
        ],
        approvalSteps: [
          {
            id: PURCHASE.step,
            label: 'Approve',
            approveLabel: 'Approve',
            rejectLabel: 'Reject',
            permission: 'dca.purchases.approve',
            approvers: 1,
            movesMoney: false,
          },
        ],
      },
      created_by: author.id,
    });
  });
}

/** Ask for an approval, as the workflow service does, inside `member`'s transaction. */
export const ask = (client: pg.ClientBase, tenant: TestTenant, version: string, member: Member) =>
  insertRow(client, 'app.approval_request', {
    tenant_id: tenant.id,
    definition_version_id: version,
    step_id: PURCHASE.step,
    requested_by: member.id,
  });

/** An open project with a purchase, one quote for it and the workflow, in a tenant of their own. */
export async function addPurchaseParts(tenant: TestTenant, member: Member) {
  const version = await addWorkflow(tenant, member);
  return asMigratorIn(tenant.id, async (client) => {
    const project = await addProject(client, tenant, member.id);
    const supplier = await addOrganisation(client, tenant);
    const purchase = await insertRow(
      client,
      'dca.purchase',
      purchaseRow(tenant, member.id, project),
    );
    const quote = await insertRow(
      client,
      'dca.quote',
      quoteRow(tenant, member.id, { purchase, supplier }),
    );
    return { version, project, supplier, purchase, quote };
  });
}

export type PurchaseParts = Awaited<ReturnType<typeof addPurchaseParts>>;

export const approvalRow = (
  tenant: TestTenant,
  member: Member,
  parts: PurchaseParts,
  request: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  purchase_id: parts.purchase,
  quote_id: parts.quote,
  amount_minor: 850_000,
  quotes_held: 1,
  quotes_wanted: 1,
  reason: 'Synthetic reason.',
  approval_request_id: request,
  created_by: member.id,
  ...change,
});
