// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every membership table (architecture rule 2), and
// each composite foreign key refusing another tenant's row.

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial, type RowFactory } from '../cross-tenant.ts';
import { addFile } from '../grants/application-fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addMemberParts,
  eventRow,
  evidenceRow,
  gradeRow,
  insertOutcome,
  listItemRow,
  memberRow,
  paymentRow,
  reviewRow,
  rows,
  settingRow,
  sharedEventRow,
  type MemberParts,
} from './fixtures.ts';

type OnMember = keyof typeof rows;

const onMember =
  (table: OnMember): RowFactory =>
  async (client, tenant) =>
    rows[table](tenant, await addMemberParts(client, tenant));

const byStaff =
  (row: (tenant: TestTenant, staff: string) => Row): RowFactory =>
  async (client, tenant) =>
    row(tenant, await addMember(client, tenant));

const memberParts = async (
  client: Parameters<RowFactory>[0],
  tenant: TestTenant,
): Promise<Pick<MemberParts, 'staff' | 'person' | 'grade'>> => {
  const staff = await addMember(client, tenant);
  return {
    staff,
    person: await addPerson(client, tenant),
    grade: await insertRow(client, 'membership.grade', gradeRow(tenant, staff)),
  };
};

// Each factory adds no other row to the table under test, so the blind
// statements meet one row a tenant, and no row another still refers to.
const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'membership.setting': byStaff(settingRow),
  'membership.grade': byStaff(gradeRow),
  'membership.list_item': byStaff(listItemRow),
  'membership.review': byStaff(reviewRow),
  'membership.member': async (client, tenant) =>
    memberRow(tenant, await memberParts(client, tenant)),
  'membership.event': async (client, tenant) => {
    const staff = await addMember(client, tenant);
    const shared = await insertRow(client, 'engage.event', sharedEventRow(tenant, staff));
    return eventRow(tenant, staff, shared);
  },
  'membership.payment': async (client, tenant) => {
    const parts = await addMemberParts(client, tenant);
    const charge = await insertRow(client, 'membership.charge', rows.charge(tenant, parts));
    return paymentRow(tenant, parts, charge);
  },
  'membership.evidence': async (client, tenant) => {
    const parts = await addMemberParts(client, tenant);
    return evidenceRow(tenant, parts, await addFile(client, tenant, parts.staff));
  },
  'membership.contact': onMember('contact'),
  'membership.application': onMember('application'),
  'membership.term': onMember('term'),
  'membership.charge': onMember('charge'),
  'membership.notice': onMember('notice'),
  'membership.event_price': onMember('event_price'),
  'membership.booking': onMember('booking'),
  'membership.goal': onMember('goal'),
  'membership.review_member': onMember('review_member'),
  'membership.directory_entry': onMember('directory_entry'),
  'membership.plan': async (client, tenant) => {
    const parts = await memberParts(client, tenant);
    const member = await insertRow(client, 'membership.member', memberRow(tenant, parts));
    return rows.plan(tenant, { ...parts, member } as MemberParts);
  },
  'membership.activity': async (client, tenant) => {
    const parts = await memberParts(client, tenant);
    const member = await insertRow(client, 'membership.member', memberRow(tenant, parts));
    const item = await insertRow(client, 'membership.list_item', listItemRow(tenant, parts.staff));
    return rows.activity(tenant, { ...parts, member, item } as MemberParts);
  },
};

describe('membership cross-tenant denial', { timeout: 120_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );
});

describe('membership foreign keys across tenants', { timeout: 60_000 }, () => {
  interface Fixture extends MemberParts {
    readonly charge: string;
    readonly term: string;
    readonly booking: string;
    readonly goal: string;
    readonly file: string;
    readonly spare: string;
  }
  let a: TestTenant;
  let own: Fixture;
  let other: Fixture;

  beforeAll(async () => {
    const add = (tenant: TestTenant): Promise<Fixture> =>
      asMigratorIn(tenant.id, async (client) => {
        const parts = await addMemberParts(client, tenant);
        const row = (table: OnMember) =>
          insertRow(client, `membership.${table}`, rows[table](tenant, parts));
        return {
          ...parts,
          charge: await row('charge'),
          term: await row('term'),
          booking: await row('booking'),
          goal: await row('goal'),
          file: await addFile(client, tenant, parts.staff),
          spare: await addPerson(client, tenant),
        };
      });
    a = await createTestTenant();
    own = await add(a);
    other = await add(await createTestTenant());
  });

  const cases = (): [string, string, Row][] => {
    const with_ = (change: Partial<Fixture>): Fixture => ({ ...own, ...change });
    const later = { starts_on: '2027-01-01', ends_on: '2027-12-31' };
    const member = with_({ member: other.member });
    return [
      ['person', 'membership.member', memberRow(a, with_({ person: other.spare }))],
      [
        'grade',
        'membership.member',
        memberRow(a, with_({ person: own.spare, grade: other.grade })),
      ],
      ['person', 'membership.contact', rows.contact(a, with_({ person: other.spare }))],
      ['member', 'membership.contact', rows.contact(a, member)],
      ['member', 'membership.application', rows.application(a, member)],
      ['grade', 'membership.application', rows.application(a, with_({ grade: other.grade }))],
      ['member', 'membership.term', rows.term(a, member)],
      ['grade', 'membership.term', rows.term(a, with_({ grade: other.grade }), later)],
      ['member', 'membership.charge', rows.charge(a, member)],
      [
        'term',
        'membership.charge',
        rows.charge(a, own, {
          kind: 'subscription',
          grade_id: own.grade,
          covers_from: '2026-01-01',
          term_id: other.term,
        }),
      ],
      ['charge', 'membership.payment', paymentRow(a, own, other.charge)],
      ['method', 'membership.payment', paymentRow(a, own, own.charge, { method_id: other.item })],
      ['member', 'membership.notice', rows.notice(a, member)],
      ['person', 'membership.notice', rows.notice(a, with_({ person: other.spare }))],
      ['event', 'membership.event_price', rows.event_price(a, with_({ event: other.event }))],
      ['grade', 'membership.event_price', rows.event_price(a, with_({ grade: other.grade }))],
      ['event', 'membership.booking', rows.booking(a, with_({ event: other.event }))],
      [
        'member',
        'membership.booking',
        rows.booking(a, with_({ member: other.member, person: own.spare })),
      ],
      [
        'charge',
        'membership.booking',
        rows.booking(a, with_({ person: own.spare }), { charge_id: other.charge }),
      ],
      ['member', 'membership.plan', rows.plan(a, member)],
      ['plan', 'membership.goal', rows.goal(a, with_({ plan: other.plan }))],
      ['kind', 'membership.activity', rows.activity(a, with_({ item: other.item }))],
      ['goal', 'membership.activity', rows.activity(a, own, { goal_id: other.goal })],
      ['booking', 'membership.activity', rows.activity(a, own, { booking_id: other.booking })],
      [
        'activity',
        'membership.evidence',
        evidenceRow(a, with_({ activity: other.activity }), own.file),
      ],
      [
        'review',
        'membership.review_member',
        rows.review_member(a, with_({ review: other.review })),
      ],
      ['member', 'membership.review_member', rows.review_member(a, member)],
      ['member', 'membership.directory_entry', rows.directory_entry(a, member)],
    ];
  };

  it('refuse each reference to another tenant', async () => {
    for (const [kind, table, row] of cases()) {
      const role = table === 'membership.notice' ? 'migrator' : 'app_api';
      expect(await insertOutcome(role, a, table, row), `${table} with B's ${kind}`).toBe('23503');
    }
  });
});
