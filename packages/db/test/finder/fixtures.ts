// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the finder tests (migrations 0442 and 0443), with plainly
// synthetic values. Rows are added through a client with the tenant set, as
// migrator, except a sign-off, which a member's session asks for.

import { randomBytes, randomUUID } from 'node:crypto';

import type pg from 'pg';

import { addSessionMember, committedAs } from '../app/workflow-fixtures.ts';
import { addMember, asMigratorIn, insertRow, type Row, type TestTenant } from '../tenants.ts';

const by = (member: string) => ({ created_by: member, updated_by: member });

export const stageRow = (tenant: TestTenant, member: string, kind = 'preparing'): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic stage ${randomUUID()}`,
  kind,
  ...by(member),
});

export const choiceRow = (tenant: TestTenant, member: string, list = 'result_reason'): Row => ({
  tenant_id: tenant.id,
  list,
  name: `Synthetic choice ${randomUUID()}`,
  ...by(member),
});

export const funderRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic funder ${randomUUID()}`,
  ...by(member),
  ...change,
});

export const fundRow = (
  tenant: TestTenant,
  member: string,
  funder: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  funder_id: funder,
  name: `Synthetic fund ${randomUUID()}`,
  currency: 'GBP',
  ...by(member),
  ...change,
});

export const answerRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  title: `Synthetic answer ${randomUUID()}`,
  ...by(member),
  ...change,
});

export interface BidParts {
  readonly member: string;
  readonly funder: string;
  readonly fund: string;
  readonly preparing: string;
  readonly sent: string;
  readonly won: string;
  readonly bid: string;
}

export const bidRow = (
  tenant: TestTenant,
  parts: Omit<BidParts, 'bid' | 'won' | 'sent'>,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  title: 'Synthetic bid',
  funder_id: parts.funder,
  fund_id: parts.fund,
  stage_id: parts.preparing,
  state: 'preparing',
  owner_id: parts.member,
  currency: 'GBP',
  asked_minor: 500_000,
  ...by(parts.member),
  ...change,
});

/** A fund, a stage of three kinds, and one bid being prepared. */
export async function addBidParts(client: pg.ClientBase, tenant: TestTenant): Promise<BidParts> {
  const member = await addMember(client, tenant);
  const funder = await insertRow(client, 'finder.funder', funderRow(tenant, member));
  const fund = await insertRow(client, 'finder.fund', fundRow(tenant, member, funder));
  const stage = (kind: string) => insertRow(client, 'finder.stage', stageRow(tenant, member, kind));
  const parts = {
    member,
    funder,
    fund,
    preparing: await stage('preparing'),
    sent: await stage('sent'),
    won: await stage('won'),
  };
  return { ...parts, bid: await insertRow(client, 'finder.bid', bidRow(tenant, parts)) };
}

export const questionRow = (tenant: TestTenant, parts: BidParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  bid_id: parts.bid,
  question: 'What will you do with the money?',
  ...by(parts.member),
  ...change,
});

export const budgetRow = (tenant: TestTenant, parts: BidParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  bid_id: parts.bid,
  what: 'Synthetic cost',
  amount_minor: 100,
  created_by: parts.member,
  ...change,
});

export const reportRow = (tenant: TestTenant, parts: BidParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  bid_id: parts.bid,
  name: 'Synthetic report',
  due_on: '2026-12-01',
  ...by(parts.member),
  ...change,
});

/** A first reminder of the bid's deadline to its owner, as the worker's scan writes it. */
export const reminderRow = (tenant: TestTenant, parts: BidParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  bid_id: parts.bid,
  step: 'first',
  due_on: '2026-12-01',
  recipient_membership_id: parts.member,
  ...change,
});

/** A clean file of the member's, as an upload is once it has been scanned. */
export async function addCleanFile(
  client: pg.ClientBase,
  tenant: TestTenant,
  member: string,
): Promise<string> {
  const id = await insertRow(client, 'app.file', {
    tenant_id: tenant.id,
    name: 'Synthetic budget.pdf',
    content_type: 'application/pdf',
    size_bytes: 10,
    created_by: member,
  });
  await client.query(
    `UPDATE app.file SET scan_state = 'clean', sha256 = $2, storage_key = $3, scan_version = 100
      WHERE id = $1`,
    [id, randomBytes(32), `clean/${tenant.id}/${id}`],
  );
  return id;
}

/** The sign-off's workflow, as the server stores it. */
async function storeWorkflow(client: pg.ClientBase, tenant: TestTenant, member: string) {
  const permission = 'finder.bids.sign_off';
  const definition = await insertRow(client, 'app.workflow_definition', {
    tenant_id: tenant.id,
    key: 'finder.bid',
    created_by: member,
  });
  return insertRow(client, 'app.workflow_definition_version', {
    tenant_id: tenant.id,
    definition_id: definition,
    version: 1,
    document: {
      key: 'finder.bid',
      version: 1,
      sensitiveRead: false,
      states: [
        { id: 'waiting', label: 'Waiting' },
        { id: 'signed_off', label: 'Signed off', terminal: true },
      ],
      initial: 'waiting',
      transitions: [
        {
          from: 'waiting',
          to: 'signed_off',
          label: 'Sign off',
          permission,
          approval: 'sign_off',
        },
      ],
      approvalSteps: [
        {
          id: 'sign_off',
          label: 'Sign off',
          approveLabel: 'Sign off',
          rejectLabel: 'Send back',
          permission,
          approvers: 1,
          movesMoney: false,
        },
      ],
    },
    created_by: member,
  });
}

/** A request for a bid's sign-off, made and committed by a member with a live session. */
export async function addSignOffRequest(tenant: TestTenant): Promise<string> {
  const staff = await asMigratorIn(tenant.id, (client) => addSessionMember(client, tenant));
  return committedAs(tenant.id, staff, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `SELECT v.id FROM app.workflow_definition d
         JOIN app.workflow_definition_version v ON v.definition_id = d.id
        WHERE d.key = 'finder.bid'`,
    );
    return insertRow(client, 'app.approval_request', {
      tenant_id: tenant.id,
      definition_version_id: rows[0]?.id ?? (await storeWorkflow(client, tenant, staff.id)),
      step_id: 'sign_off',
      requested_by: staff.id,
    });
  });
}
