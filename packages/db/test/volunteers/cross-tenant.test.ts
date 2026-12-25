// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every volunteers table (architecture rule 2), and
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
  addSettledParts,
  addVolunteerParts,
  bookingRow,
  claimItemRow,
  claimRow,
  evidenceRow,
  hoursRow,
  insertOutcome,
  involvementRow,
  listItemRow,
  moveRow,
  noticeRow,
  receiptRow,
  reminderRow,
  requirementRow,
  roleRow,
  settingRow,
  shiftRow,
  stageRow,
  thanksRow,
  volunteerRow,
  type VolunteerParts,
} from './fixtures.ts';

// Each factory adds no other row to the table under test, so the blind
// statements meet one row a tenant, and no row another still refers to.
const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'volunteers.setting': async (client, tenant) =>
    settingRow(tenant, await addMember(client, tenant)),
  'volunteers.stage': async (client, tenant) => stageRow(tenant, await addMember(client, tenant)),
  'volunteers.requirement': async (client, tenant) =>
    requirementRow(tenant, await addMember(client, tenant)),
  'volunteers.list_item': async (client, tenant) =>
    listItemRow(tenant, await addMember(client, tenant)),
  'volunteers.role': async (client, tenant) => roleRow(tenant, await addMember(client, tenant)),
  'volunteers.role_requirement': async (client, tenant) => {
    const parts = await addSettledParts(client, tenant);
    return {
      tenant_id: tenant.id,
      role_id: parts.role,
      requirement_id: parts.requirement,
      created_by: parts.member,
    };
  },
  'volunteers.volunteer': async (client, tenant) =>
    volunteerRow(tenant, await addMember(client, tenant), await addPerson(client, tenant)),
  'volunteers.involvement': async (client, tenant) =>
    involvementRow(tenant, await addVolunteerParts(client, tenant)),
  'volunteers.stage_move': async (client, tenant) => {
    const parts = await addVolunteerParts(client, tenant);
    const part = await insertRow(client, 'volunteers.involvement', involvementRow(tenant, parts));
    return moveRow(tenant, parts, part);
  },
  'volunteers.evidence': async (client, tenant) =>
    evidenceRow(tenant, await addVolunteerParts(client, tenant)),
  'volunteers.thanks': async (client, tenant) =>
    thanksRow(tenant, await addVolunteerParts(client, tenant)),
  'volunteers.shift': async (client, tenant) =>
    shiftRow(tenant, await addSettledParts(client, tenant)),
  'volunteers.booking': async (client, tenant) => {
    const parts = await addVolunteerParts(client, tenant);
    const shift = await insertRow(client, 'volunteers.shift', shiftRow(tenant, parts));
    return bookingRow(tenant, parts, shift);
  },
  'volunteers.hours': async (client, tenant) =>
    hoursRow(tenant, await addVolunteerParts(client, tenant)),
  'volunteers.expense_claim': async (client, tenant) =>
    claimRow(tenant, await addVolunteerParts(client, tenant)),
  'volunteers.expense_item': async (client, tenant) => {
    const parts = await addVolunteerParts(client, tenant);
    const claim = await insertRow(client, 'volunteers.expense_claim', claimRow(tenant, parts));
    return claimItemRow(tenant, parts, claim);
  },
  'volunteers.receipt': async (client, tenant) => {
    const parts = await addVolunteerParts(client, tenant);
    const claim = await insertRow(client, 'volunteers.expense_claim', claimRow(tenant, parts));
    return receiptRow(tenant, parts, claim, await addFile(client, tenant, parts.member));
  },
  'volunteers.reminder': async (client, tenant) =>
    reminderRow(tenant, await addMember(client, tenant)),
  'volunteers.notice': async (client, tenant) => {
    const parts = await addVolunteerParts(client, tenant);
    const shift = await insertRow(client, 'volunteers.shift', shiftRow(tenant, parts));
    return noticeRow(tenant, parts, shift);
  },
};

describe('volunteers cross-tenant denial', { timeout: 120_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );
});

describe('volunteers foreign keys across tenants', { timeout: 60_000 }, () => {
  interface Fixture extends VolunteerParts {
    readonly part: string;
    readonly shift: string;
    readonly claim: string;
    readonly file: string;
    readonly spare: string;
  }
  let a: TestTenant;
  let own: Fixture;
  let other: Fixture;

  beforeAll(async () => {
    const add = (tenant: TestTenant): Promise<Fixture> =>
      asMigratorIn(tenant.id, async (client) => {
        const parts = await addVolunteerParts(client, tenant);
        return {
          ...parts,
          part: await insertRow(client, 'volunteers.involvement', involvementRow(tenant, parts)),
          shift: await insertRow(client, 'volunteers.shift', shiftRow(tenant, parts)),
          claim: await insertRow(client, 'volunteers.expense_claim', claimRow(tenant, parts)),
          file: await addFile(client, tenant, parts.member),
          spare: await addPerson(client, tenant),
        };
      });
    a = await createTestTenant();
    own = await add(a);
    other = await add(await createTestTenant());
  });

  const cases = (): [string, string, Row][] => [
    ['membership', 'volunteers.role', roleRow(a, own.member, { lead_id: other.member })],
    ['person', 'volunteers.volunteer', volunteerRow(a, own.member, other.spare)],
    [
      'volunteer',
      'volunteers.involvement',
      involvementRow(a, { ...own, volunteer: other.volunteer }),
    ],
    ['stage', 'volunteers.stage_move', moveRow(a, { ...own, stage: other.stage }, own.part)],
    ['involvement', 'volunteers.stage_move', moveRow(a, own, other.part)],
    [
      'requirement',
      'volunteers.evidence',
      evidenceRow(a, { ...own, requirement: other.requirement }),
    ],
    ['volunteer', 'volunteers.evidence', evidenceRow(a, { ...own, volunteer: other.volunteer })],
    ['kind', 'volunteers.thanks', thanksRow(a, { ...own, kind: other.kind })],
    ['role', 'volunteers.shift', shiftRow(a, { ...own, role: other.role })],
    ['shift', 'volunteers.booking', bookingRow(a, own, other.shift)],
    [
      'volunteer',
      'volunteers.booking',
      bookingRow(a, { ...own, volunteer: other.volunteer }, own.shift),
    ],
    ['role', 'volunteers.hours', hoursRow(a, { ...own, role: other.role })],
    ['volunteer', 'volunteers.hours', hoursRow(a, { ...own, volunteer: other.volunteer })],
    ['volunteer', 'volunteers.expense_claim', claimRow(a, { ...own, volunteer: other.volunteer })],
    ['kind', 'volunteers.expense_item', claimItemRow(a, { ...own, kind: other.kind }, own.claim)],
    ['claim', 'volunteers.receipt', receiptRow(a, own, other.claim, own.file)],
    ['file', 'volunteers.receipt', receiptRow(a, own, own.claim, other.file)],
    ['shift', 'volunteers.notice', noticeRow(a, own, other.shift)],
    [
      'volunteer',
      'volunteers.notice',
      noticeRow(a, { ...own, volunteer: other.volunteer }, own.shift),
    ],
  ];

  it('refuse each reference to another tenant', async () => {
    for (const [kind, table, row] of cases()) {
      const granted = { ...row };
      expect(await insertOutcome('app_api', a, table, granted), `${table} with B's ${kind}`).toBe(
        '23503',
      );
    }
  });
});
