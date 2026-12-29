// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the funds tests (migrations 0409, 0500 and 0563), with plainly
// synthetic values. Funds, periods and budgets are added as migrator with the tenant
// set; a move is asked for through a member's session, because its approval
// link takes the member from the session.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';

import {
  addSessionMember,
  committedAs,
  type Member,
  type SessionOptions,
} from '../app/workflow-fixtures.ts';
import { asMigratorIn, insertRow, type Row, type TestTenant } from '../tenants.ts';

export type { Member };

const by = (member: string) => ({ created_by: member, updated_by: member });

export const addStaff = (tenant: TestTenant, options: SessionOptions = {}): Promise<Member> =>
  asMigratorIn(tenant.id, (client) => addSessionMember(client, tenant, options));

export const fundRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic fund ${randomUUID()}`,
  type_key: 'restricted',
  currency: 'GBP',
  ...by(member),
  ...change,
});

let lastYear = 1999;

/** A year's period, the one after the last, so no two in a tenant meet; name the dates where it matters. */
export function periodRow(tenant: TestTenant, member: string, change: Row = {}): Row {
  const year = (lastYear += 1);
  return {
    tenant_id: tenant.id,
    name: `Synthetic year ${randomUUID()}`,
    starts_on: `${String(year)}-04-01`,
    ends_on: `${String(year + 1)}-03-31`,
    ...by(member),
    ...change,
  };
}

export const budgetRow = (
  tenant: TestTenant,
  member: string,
  parts: { fund: string; period: string },
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  fund_id: parts.fund,
  period_id: parts.period,
  amount_minor: 1_000_000,
  currency: 'GBP',
  ...by(member),
  ...change,
});

export const allocationRow = (
  tenant: TestTenant,
  member: string,
  fund: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  fund_id: fund,
  source_module: 'grants',
  source_kind: 'award',
  source_id: randomUUID(),
  amount_minor: 250_000,
  currency: 'GBP',
  created_by: member,
  ...change,
});

export const addFund = (client: pg.ClientBase, tenant: TestTenant, member: string, change?: Row) =>
  insertRow(client, 'funds.fund', fundRow(tenant, member, change));

/** What the accounts said was in a fund. */
export const figureRow = (
  tenant: TestTenant,
  member: string,
  fund: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  fund_id: fund,
  as_at: '2026-03-31',
  amount_minor: 90_000,
  currency: 'GBP',
  created_by: member,
  ...change,
});

/** A share of what is held, a month at a time. */
export const ruleRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic charge ${randomUUID()}`,
  currency: 'GBP',
  basis: 'held',
  rate: 150,
  measured: 'start',
  every: 'month',
  ...by(member),
  ...change,
});

/** A fund charged under a rule. */
export const fundChargeRow = (
  tenant: TestTenant,
  member: string,
  parts: { fund: string; rule: string },
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  fund_id: parts.fund,
  rule_id: parts.rule,
  currency: 'GBP',
  starts_on: '2026-04-01',
  ...by(member),
  ...change,
});

/** A sum that moved in a fund: income, unless `change` says otherwise. */
export const entryRow = (
  tenant: TestTenant,
  member: string,
  fund: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  fund_id: fund,
  kind: 'income',
  moved_on: '2026-04-30',
  amount_minor: 2_500,
  currency: 'GBP',
  created_by: member,
  ...change,
});

/** What a donor said about an award from a fund. */
export const donorViewRow = (
  tenant: TestTenant,
  member: string,
  parts: { fund: string; donor: string },
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  fund_id: parts.fund,
  donor_party_id: parts.donor,
  source_module: 'grants',
  source_kind: 'award',
  source_id: randomUUID(),
  answer: 'agreed',
  given_on: '2026-04-30',
  created_by: member,
  ...change,
});

export const MOVE = { key: 'funds.budget_move', step: 'approve_move' } as const;

/** The shipped workflow with one approver, as the server stores it, or the one the tenant has. */
export async function addWorkflow(tenant: TestTenant, author: Member): Promise<string> {
  const { rows } = await asMigratorIn(tenant.id, (client) =>
    client.query<{ id: string }>(
      `SELECT v.id FROM app.workflow_definition d
         JOIN app.workflow_definition_version v ON v.definition_id = d.id
        WHERE d.key = $1`,
      [MOVE.key],
    ),
  );
  if (rows[0] !== undefined) return rows[0].id;
  return committedAs(tenant.id, author, async (client) => {
    const definition = await insertRow(client, 'app.workflow_definition', {
      tenant_id: tenant.id,
      key: MOVE.key,
      created_by: author.id,
    });
    return insertRow(client, 'app.workflow_definition_version', {
      tenant_id: tenant.id,
      definition_id: definition,
      version: 1,
      document: {
        key: MOVE.key,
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
            permission: 'funds.moves.approve',
            approval: MOVE.step,
          },
        ],
        approvalSteps: [
          {
            id: MOVE.step,
            label: 'Approve',
            approveLabel: 'Approve',
            rejectLabel: 'Reject',
            permission: 'funds.moves.approve',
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
    step_id: MOVE.step,
    requested_by: member.id,
  });

/** Two funds with budgets in one period, and the workflow, in a tenant of their own. */
export async function addMoveParts(tenant: TestTenant, member: Member) {
  const version = await addWorkflow(tenant, member);
  return asMigratorIn(tenant.id, async (client) => {
    const period = await insertRow(client, 'funds.period', periodRow(tenant, member.id));
    const from = await addFund(client, tenant, member.id);
    const to = await addFund(client, tenant, member.id);
    for (const fund of [from, to]) {
      await insertRow(client, 'funds.budget', budgetRow(tenant, member.id, { fund, period }));
    }
    return { version, period, from, to };
  });
}

export type MoveParts = Awaited<ReturnType<typeof addMoveParts>>;

export const moveRow = (
  tenant: TestTenant,
  member: Member,
  parts: MoveParts,
  request: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  from_fund_id: parts.from,
  from_period_id: parts.period,
  to_fund_id: parts.to,
  to_period_id: parts.period,
  amount_minor: 100_000,
  currency: 'GBP',
  reason: 'Synthetic reason.',
  approval_request_id: request,
  created_by: member.id,
  ...change,
});
