// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the governance tests (migrations 0163, 0417 and 0471), with plainly
// synthetic values. Rows are added through a client with the tenant set,
// as migrator.

import { randomBytes, randomUUID } from 'node:crypto';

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

const day = '2026-12-01';

export const settingRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  likelihood_words: ['1', '2', '3', '4', '5'],
  impact_words: ['1', '2', '3', '4', '5'],
  severity_words: ['1', '2', '3', '4'],
  medium_from: 6,
  high_from: 15,
  risk_categories: ['Synthetic'],
  policy_categories: ['Synthetic'],
  incident_kinds: ['Synthetic'],
  risk_review_months: 3,
  policy_review_months: 12,
  interests_months: 12,
  review_conflict_rule: 'warn',
  updated_by: member,
  ...change,
});

export const riskRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  title: 'Synthetic risk',
  category: 'Synthetic',
  likelihood: 3,
  impact: 4,
  identified_on: day,
  ...by(member),
  ...change,
});

export const ratingRow = (
  tenant: TestTenant,
  member: string,
  risk: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  risk_id: risk,
  rated_on: day,
  likelihood: 3,
  impact: 4,
  rated_by: member,
  ...change,
});

export const policyRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  title: 'Synthetic policy',
  category: 'Synthetic',
  review_months: 12,
  ...by(member),
  ...change,
});

export const versionRow = (
  tenant: TestTenant,
  member: string,
  policy: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  policy_id: policy,
  number: 1,
  body: 'Synthetic wording.',
  ...by(member),
  ...change,
});

export const incidentRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  title: 'Synthetic incident',
  kind: 'Synthetic',
  severity: 2,
  happened_on: day,
  reported_on: day,
  ...by(member),
  ...change,
});

export const noticeRow = (
  tenant: TestTenant,
  member: string,
  incident: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  incident_id: incident,
  told: 'Synthetic regulator',
  told_on: day,
  created_by: member,
  ...change,
});

export const confirmationRow = (
  tenant: TestTenant,
  member: string,
  person: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  person_id: person,
  confirmed_on: day,
  confirmed_by: member,
  ...change,
});

export const accessRow = (
  tenant: TestTenant,
  member: string,
  person: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  person_id: person,
  email: 'trustee@example.org',
  token_hash: randomBytes(32).toString('hex'),
  ...by(member),
  ...change,
});

export const proposalRow = (
  tenant: TestTenant,
  parts: Pick<GovernanceParts, 'member' | 'board'>,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  board_id: parts.board,
  title: 'Synthetic proposal',
  body: 'Synthetic wording.',
  closes_on: '2099-12-31',
  ...by(parts.member),
  ...change,
});

export const answerRow = (
  tenant: TestTenant,
  proposal: string,
  person: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  proposal_id: proposal,
  person_id: person,
  choice: 'for',
  ...change,
});

export const commentRow = (
  tenant: TestTenant,
  member: string,
  proposal: string,
  person: string | null,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  proposal_id: proposal,
  person_id: person,
  body: 'Synthetic comment.',
  created_by: member,
  ...change,
});

export const meetingCommentRow = (
  tenant: TestTenant,
  { member, meeting }: Pick<GovernanceParts, 'member' | 'meeting'>,
  person: string | null,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  meeting_id: meeting,
  person_id: person,
  body: 'Synthetic question.',
  created_by: member,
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
