// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the volunteers tests (migrations 0410 and 0411), with plainly
// synthetic values. Rows are added through a client with the tenant set, as
// migrator.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';

import type { LoginRole } from '../../scripts/roles.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asRoleIn,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';

const by = (member: string): Row => ({ created_by: member, updated_by: member });

export const settingRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  ...by(member),
  ...change,
});

export const stageRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic stage ${randomUUID().slice(0, 8)}`,
  kind: 'active',
  position: 0,
  ...by(member),
  ...change,
});

export const requirementRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic check ${randomUUID().slice(0, 8)}`,
  kind: 'check',
  position: 0,
  ...by(member),
  ...change,
});

export const listItemRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  list: 'expense_kind',
  name: `Synthetic kind ${randomUUID().slice(0, 8)}`,
  position: 0,
  ...by(member),
  ...change,
});

export const roleRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  title: 'Synthetic garden helper',
  summary: 'Help in the synthetic garden.',
  ...by(member),
  ...change,
});

export const volunteerRow = (
  tenant: TestTenant,
  member: string,
  person: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  person_id: person,
  since_on: '2026-01-05',
  ...by(member),
  ...change,
});

export interface SettledParts {
  readonly member: string;
  readonly stage: string;
  readonly requirement: string;
  readonly kind: string;
  readonly role: string;
}

/** A member, and one stage, requirement, expense kind and role of theirs. */
export async function addSettledParts(
  client: pg.ClientBase,
  tenant: TestTenant,
): Promise<SettledParts> {
  const member = await addMember(client, tenant, ['tenant_admin']);
  return {
    member,
    stage: await insertRow(client, 'volunteers.stage', stageRow(tenant, member)),
    requirement: await insertRow(client, 'volunteers.requirement', requirementRow(tenant, member)),
    kind: await insertRow(client, 'volunteers.list_item', listItemRow(tenant, member)),
    role: await insertRow(client, 'volunteers.role', roleRow(tenant, member)),
  };
}

export interface VolunteerParts extends SettledParts {
  readonly person: string;
  readonly volunteer: string;
}

/** The same, with a person who volunteers. */
export async function addVolunteerParts(
  client: pg.ClientBase,
  tenant: TestTenant,
): Promise<VolunteerParts> {
  const parts = await addSettledParts(client, tenant);
  const person = await addPerson(client, tenant);
  return {
    ...parts,
    person,
    volunteer: await insertRow(
      client,
      'volunteers.volunteer',
      volunteerRow(tenant, parts.member, person),
    ),
  };
}

export const involvementRow = (
  tenant: TestTenant,
  parts: VolunteerParts,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  volunteer_id: parts.volunteer,
  role_id: parts.role,
  stage_id: parts.stage,
  source: 'staff',
  ...by(parts.member),
  ...change,
});

export const moveRow = (
  tenant: TestTenant,
  parts: VolunteerParts,
  involvement: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  involvement_id: involvement,
  to_stage_id: parts.stage,
  created_by: parts.member,
  ...change,
});

export const evidenceRow = (tenant: TestTenant, parts: VolunteerParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  volunteer_id: parts.volunteer,
  requirement_id: parts.requirement,
  status: 'asked',
  ...by(parts.member),
  ...change,
});

export const thanksRow = (tenant: TestTenant, parts: VolunteerParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  volunteer_id: parts.volunteer,
  kind_id: parts.kind,
  given_on: '2026-10-01',
  ...by(parts.member),
  ...change,
});

export const shiftRow = (tenant: TestTenant, parts: SettledParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  role_id: parts.role,
  starts_at: '2026-11-25T10:00:00Z',
  ends_at: '2026-11-25T12:00:00Z',
  places: 2,
  ...by(parts.member),
  ...change,
});

export const bookingRow = (
  tenant: TestTenant,
  parts: VolunteerParts,
  shift: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  shift_id: shift,
  volunteer_id: parts.volunteer,
  source: 'staff',
  ...by(parts.member),
  ...change,
});

export const hoursRow = (tenant: TestTenant, parts: VolunteerParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  volunteer_id: parts.volunteer,
  role_id: parts.role,
  worked_on: '2026-11-01',
  minutes: 90,
  ...by(parts.member),
  ...change,
});

export const claimRow = (
  tenant: TestTenant,
  parts: Pick<VolunteerParts, 'volunteer' | 'member'>,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  volunteer_id: parts.volunteer,
  currency: 'GBP',
  total_minor: 540,
  ...by(parts.member),
  ...change,
});

export const claimItemRow = (
  tenant: TestTenant,
  parts: VolunteerParts,
  claim: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  claim_id: claim,
  kind_id: parts.kind,
  position: 0,
  spent_on: '2026-11-01',
  amount_minor: 540,
  created_by: parts.member,
  ...change,
});

export const receiptRow = (
  tenant: TestTenant,
  parts: Pick<VolunteerParts, 'member'>,
  claim: string,
  file: string,
): Row => ({ tenant_id: tenant.id, claim_id: claim, file_id: file, created_by: parts.member });

export const reminderRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  day: '2026-11-18',
  recipient_membership_id: member,
  soon: 1,
  lapsed: 0,
  ...change,
});

export const noticeRow = (
  tenant: TestTenant,
  parts: VolunteerParts,
  shift: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  volunteer_id: parts.volunteer,
  kind: 'shift_moved',
  shift_id: shift,
  ...change,
});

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
