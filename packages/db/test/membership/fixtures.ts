// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the membership tests (migrations 0448 to 0452), with plainly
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

const by = (staff: string): Row => ({ created_by: staff, updated_by: staff });
const named = (what: string) => `Synthetic ${what} ${randomUUID().slice(0, 8)}`;

/** One of everything a member's other rows may name. */
export interface MemberParts {
  readonly staff: string;
  readonly person: string;
  readonly grade: string;
  readonly item: string;
  readonly member: string;
  readonly event: string;
  readonly plan: string;
  readonly activity: string;
  readonly review: string;
}

type Make = (tenant: TestTenant, parts: MemberParts, change?: Row) => Row;

export const settingRow = (tenant: TestTenant, staff: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  currency: 'GBP',
  ...by(staff),
  ...change,
});

export const gradeRow = (tenant: TestTenant, staff: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: named('grade'),
  price_minor: 9600,
  position: 0,
  ...by(staff),
  ...change,
});

export const listItemRow = (tenant: TestTenant, staff: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  list: 'activity_kind',
  name: named('item'),
  position: 0,
  ...by(staff),
  ...change,
});

export const reviewRow = (tenant: TestTenant, staff: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  title: 'Synthetic review',
  starts_on: '2026-01-01',
  ends_on: '2026-12-31',
  method: 'sha256_rank_v1',
  seed: 'synthetic',
  requested: 5,
  population: 20,
  reply_by: '2027-02-28',
  ...by(staff),
  ...change,
});

export const memberRow = (
  tenant: TestTenant,
  parts: Pick<MemberParts, 'staff' | 'grade' | 'person'>,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  person_id: parts.person,
  number: randomUUID().slice(0, 8),
  status: 'member',
  grade_id: parts.grade,
  joined_on: '2026-01-01',
  ...by(parts.staff),
  ...change,
});

export const sharedEventRow = (tenant: TestTenant, staff: string): Row => ({
  tenant_id: tenant.id,
  title: 'Synthetic workshop',
  kind: 'workshop',
  starts_on: '2026-12-01',
  ...by(staff),
});

export const eventRow = (
  tenant: TestTenant,
  staff: string,
  event: string,
  change: Row = {},
): Row => ({ tenant_id: tenant.id, event_id: event, ...by(staff), ...change });

/** The rows that hang off a member, with nothing in them but what they need. */
export const rows = {
  contact: (tenant, parts, change = {}) => ({
    tenant_id: tenant.id,
    member_id: parts.member,
    person_id: parts.person,
    created_by: parts.staff,
    ...change,
  }),
  application: (tenant, parts, change = {}) => ({
    tenant_id: tenant.id,
    member_id: parts.member,
    kind: 'join',
    grade_id: parts.grade,
    source: 'portal',
    ...by(parts.staff),
    ...change,
  }),
  term: (tenant, parts, change = {}) => ({
    tenant_id: tenant.id,
    member_id: parts.member,
    grade_id: parts.grade,
    starts_on: '2026-01-01',
    ends_on: '2026-12-31',
    ...by(parts.staff),
    ...change,
  }),
  charge: (tenant, parts, change = {}) => ({
    tenant_id: tenant.id,
    member_id: parts.member,
    kind: 'other',
    words: 'Synthetic certificate',
    amount_minor: 1500,
    currency: 'GBP',
    due_on: '2026-02-01',
    ...by(parts.staff),
    ...change,
  }),
  notice: (tenant, parts, change = {}) => ({
    tenant_id: tenant.id,
    member_id: parts.member,
    person_id: parts.person,
    kind: 'application',
    ...change,
  }),
  event_price: (tenant, parts, change = {}) => ({
    tenant_id: tenant.id,
    event_id: parts.event,
    grade_id: parts.grade,
    price_minor: 500,
    created_by: parts.staff,
    ...change,
  }),
  booking: (tenant, parts, change = {}) => ({
    tenant_id: tenant.id,
    event_id: parts.event,
    member_id: parts.member,
    person_id: parts.person,
    source: 'portal',
    ...by(parts.staff),
    ...change,
  }),
  plan: (tenant, parts, change = {}) => ({
    tenant_id: tenant.id,
    member_id: parts.member,
    starts_on: '2025-01-01',
    ends_on: '2025-12-31',
    ...by(parts.staff),
    ...change,
  }),
  goal: (tenant, parts, change = {}) => ({
    tenant_id: tenant.id,
    member_id: parts.member,
    plan_id: parts.plan,
    words: 'Learn a synthetic skill',
    ...by(parts.staff),
    ...change,
  }),
  activity: (tenant, parts, change = {}) => ({
    tenant_id: tenant.id,
    member_id: parts.member,
    done_on: '2026-03-01',
    kind_id: parts.item,
    title: 'Synthetic course',
    amount: 2.5,
    ...by(parts.staff),
    ...change,
  }),
  review_member: (tenant, parts, change = {}) => ({
    tenant_id: tenant.id,
    review_id: parts.review,
    member_id: parts.member,
    rank: 1,
    ...by(parts.staff),
    ...change,
  }),
  directory_entry: (tenant, parts, change = {}) => ({
    tenant_id: tenant.id,
    member_id: parts.member,
    ...by(parts.staff),
    ...change,
  }),
} satisfies Record<string, Make>;

export const paymentRow = (
  tenant: TestTenant,
  parts: MemberParts,
  charge: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  charge_id: charge,
  amount_minor: 1500,
  kind: 'payment',
  paid_on: '2026-02-03',
  created_by: parts.staff,
  ...change,
});

export const evidenceRow = (
  tenant: TestTenant,
  parts: MemberParts,
  file: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  member_id: parts.member,
  activity_id: parts.activity,
  file_id: file,
  created_by: parts.staff,
  ...change,
});

/** A member of the organisation, a grade and list item, and one row of each kind another may name. */
export async function addMemberParts(
  client: pg.ClientBase,
  tenant: TestTenant,
  change: Row = {},
): Promise<MemberParts> {
  const staff = await addMember(client, tenant, ['tenant_admin']);
  const person = await addPerson(client, tenant);
  const add = (table: string, row: Row) => insertRow(client, table, row);
  const grade = await add('membership.grade', gradeRow(tenant, staff));
  const shared = await add('engage.event', sharedEventRow(tenant, staff));
  const base = {
    staff,
    person,
    grade,
    item: await add('membership.list_item', listItemRow(tenant, staff)),
    member: await add('membership.member', memberRow(tenant, { staff, person, grade }, change)),
    event: await add('membership.event', eventRow(tenant, staff, shared)),
    review: await add('membership.review', reviewRow(tenant, staff)),
    plan: '',
    activity: '',
  };
  return {
    ...base,
    plan: await add('membership.plan', rows.plan(tenant, base)),
    activity: await add('membership.activity', rows.activity(tenant, base)),
  };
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
