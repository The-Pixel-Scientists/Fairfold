// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the governance tests (migration 0163), with plainly
// synthetic values. Rows are added through a client with the tenant set,
// as migrator.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';

import type { LoginRole } from '../../scripts/roles.ts';
import {
  addMember,
  asRoleIn,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';

const by = (member: string) => ({ created_by: member, updated_by: member });

export const boardRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic board ${randomUUID()}`,
  ...by(member),
  ...change,
});

export interface GovernanceParts {
  readonly member: string;
  readonly board: string;
  readonly meeting: string;
}

export const meetingRow = (
  tenant: TestTenant,
  parts: Pick<GovernanceParts, 'member' | 'board'>,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  board_id: parts.board,
  title: 'Synthetic quarterly meeting',
  held_on: '2026-12-01',
  ...by(parts.member),
  ...change,
});

export const agendaItemRow = (tenant: TestTenant, meeting: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  meeting_id: meeting,
  position: 0,
  title: 'Synthetic agenda item',
  ...change,
});

export const decisionRow = (tenant: TestTenant, parts: GovernanceParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  board_id: parts.board,
  meeting_id: parts.meeting,
  title: 'Synthetic decision',
  outcome: 'Approved',
  decided_on: '2026-12-01',
  ...by(parts.member),
  ...change,
});

export const ruleRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  duty: 'Synthetic approval',
  holder_kind: 'role',
  holder_role: 'programme_manager',
  ...by(member),
  ...change,
});

export const seatRow = (
  tenant: TestTenant,
  parts: Pick<GovernanceParts, 'member' | 'board'>,
  person: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  board_id: parts.board,
  person_id: person,
  role: 'Trustee',
  ...by(parts.member),
  ...change,
});

export const interestRow = (
  tenant: TestTenant,
  member: string,
  person: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  person_id: person,
  nature: 'Synthetic interest',
  summary: 'Synthetic summary of an interest.',
  declared_on: '2026-11-01',
  ...by(member),
  ...change,
});

export const voteRow = (
  tenant: TestTenant,
  decision: string,
  person: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  decision_id: decision,
  person_id: person,
  choice: 'for',
  ...change,
});

export const attendanceRow = (
  tenant: TestTenant,
  parts: GovernanceParts,
  person: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  meeting_id: parts.meeting,
  person_id: person,
  status: 'present',
  recorded_by: parts.member,
  ...change,
});

/** A member, a board of theirs and one planned meeting of it, as migrator. */
export async function addGovernanceParts(
  client: pg.ClientBase,
  tenant: TestTenant,
): Promise<GovernanceParts> {
  const member = await addMember(client, tenant, ['tenant_admin']);
  const board = await insertRow(client, 'governance.board', boardRow(tenant, member));
  const meeting = await insertRow(
    client,
    'governance.meeting',
    meetingRow(tenant, { member, board }),
  );
  return { member, board, meeting };
}

/** The SQLSTATE of inserting `row` into `table` as `role`, always undone, or ok. */
export function insertOutcome(
  role: LoginRole,
  tenant: TestTenant,
  table: string,
  row: Row,
): Promise<string> {
  return asRoleIn(role, tenant.id, (client) => {
    const { text, values } = insertStatement(client, table, row);
    return outcome(client, text, values);
  });
}
