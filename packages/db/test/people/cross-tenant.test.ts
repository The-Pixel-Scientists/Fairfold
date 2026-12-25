// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every people table (architecture rule 2), and each
// composite foreign key refusing another tenant's row.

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
  addCandidateParts,
  addVacancyParts,
  candidateRow,
  criterionRow,
  documentRow,
  insertOutcome,
  listItemRow,
  monitoringRow,
  moveRow,
  noticeRow,
  namedRefereeRow,
  offerCheckRow,
  offerRow,
  referenceAnswerRow,
  referenceRow,
  panelMemberRow,
  questionRow,
  scoreRow,
  settingRow,
  sheetRow,
  slotRow,
  stageRow,
  vacancyRow,
  wantedDocumentRow,
  type CandidateParts,
} from './fixtures.ts';

// Each factory adds no other row to the table under test, so the blind
// statements meet one row a tenant, and no row another still refers to.
const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'people.setting': async (client, tenant) => settingRow(tenant, await addMember(client, tenant)),
  'people.stage': async (client, tenant) => stageRow(tenant, await addMember(client, tenant)),
  'people.list_item': async (client, tenant) =>
    listItemRow(tenant, await addMember(client, tenant)),
  'people.vacancy': async (client, tenant) => vacancyRow(tenant, await addMember(client, tenant)),
  'people.panel_member': async (client, tenant) => {
    const member = await addMember(client, tenant);
    const vacancy = await insertRow(client, 'people.vacancy', vacancyRow(tenant, member));
    return panelMemberRow(tenant, { member, vacancy });
  },
  'people.criterion': async (client, tenant) => {
    const member = await addMember(client, tenant);
    const vacancy = await insertRow(client, 'people.vacancy', vacancyRow(tenant, member));
    return criterionRow(tenant, { member, vacancy });
  },
  'people.wanted_document': async (client, tenant) =>
    wantedDocumentRow(tenant, await addVacancyParts(client, tenant)),
  'people.question': async (client, tenant) =>
    questionRow(tenant, await addVacancyParts(client, tenant)),
  'people.candidate': async (client, tenant) =>
    candidateRow(tenant, await addVacancyParts(client, tenant), await addPerson(client, tenant)),
  'people.stage_move': async (client, tenant) =>
    moveRow(tenant, await addCandidateParts(client, tenant)),
  'people.sheet': async (client, tenant) =>
    sheetRow(tenant, await addCandidateParts(client, tenant)),
  'people.score': async (client, tenant) => {
    const parts = await addCandidateParts(client, tenant);
    return scoreRow(
      tenant,
      parts,
      await insertRow(client, 'people.sheet', sheetRow(tenant, parts)),
    );
  },
  'people.slot': async (client, tenant) => slotRow(tenant, await addVacancyParts(client, tenant)),
  'people.offer': async (client, tenant) =>
    offerRow(tenant, await addCandidateParts(client, tenant)),
  'people.offer_check': async (client, tenant) =>
    offerCheckRow(tenant, await addCandidateParts(client, tenant)),
  'people.named_referee': async (client, tenant) =>
    namedRefereeRow(tenant, await addCandidateParts(client, tenant)),
  'people.reference': async (client, tenant) =>
    referenceRow(tenant, await addCandidateParts(client, tenant)),
  'people.reference_answer': async (client, tenant) => {
    const parts = await addCandidateParts(client, tenant);
    return referenceAnswerRow(
      tenant,
      await insertRow(client, 'people.reference', referenceRow(tenant, parts)),
    );
  },
  'people.document': async (client, tenant) => {
    const parts = await addCandidateParts(client, tenant);
    return documentRow(tenant, parts, await addFile(client, tenant, parts.member));
  },
  'people.monitoring_response': async (client, tenant) =>
    monitoringRow(tenant, await addCandidateParts(client, tenant)),
  'people.notice': async (client, tenant) =>
    noticeRow(tenant, await addCandidateParts(client, tenant)),
};

describe('people cross-tenant denial', { timeout: 120_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );
});

describe('people foreign keys across tenants', { timeout: 60_000 }, () => {
  interface Fixture extends CandidateParts {
    readonly sheet: string;
    readonly spare: string;
    readonly file: string;
  }
  let a: TestTenant;
  let own: Fixture;
  let other: Fixture;

  beforeAll(async () => {
    const add = (tenant: TestTenant): Promise<Fixture> =>
      asMigratorIn(tenant.id, async (client) => {
        const parts = await addCandidateParts(client, tenant);
        return {
          ...parts,
          sheet: await insertRow(client, 'people.sheet', sheetRow(tenant, parts)),
          spare: await addPerson(client, tenant),
          file: await addFile(client, tenant, parts.member),
        };
      });
    a = await createTestTenant();
    own = await add(a);
    other = await add(await createTestTenant());
  });

  const cases = (): [string, string, Row][] => [
    [
      'membership',
      'people.vacancy',
      vacancyRow(a, own.member, { lead_membership_id: other.member }),
    ],
    ['contract', 'people.vacancy', vacancyRow(a, own.member, { contract_id: other.item })],
    ['membership', 'people.panel_member', panelMemberRow(a, own, { membership_id: other.member })],
    ['vacancy', 'people.criterion', criterionRow(a, { ...own, vacancy: other.vacancy })],
    ['item', 'people.wanted_document', wantedDocumentRow(a, { ...own, item: other.item })],
    ['criterion', 'people.question', questionRow(a, { ...own, criterion: other.criterion })],
    ['person', 'people.candidate', candidateRow(a, own, other.spare, { number: 2 })],
    [
      'vacancy',
      'people.candidate',
      candidateRow(a, { ...own, vacancy: other.vacancy }, own.spare, { number: 2 }),
    ],
    ['stage', 'people.stage_move', moveRow(a, { ...own, stage: other.stage })],
    ['candidate', 'people.stage_move', moveRow(a, { ...own, candidate: other.candidate })],
    [
      'panel member',
      'people.sheet',
      sheetRow(a, { ...own, panelMember: other.panelMember }, { step: 'interview' }),
    ],
    ['criterion', 'people.score', scoreRow(a, { ...own, criterion: other.criterion }, own.sheet)],
    ['sheet', 'people.score', scoreRow(a, own, other.sheet)],
    ['stage', 'people.slot', slotRow(a, { ...own, stage: other.stage })],
    ['candidate', 'people.offer', offerRow(a, { ...own, candidate: other.candidate })],
    ['item', 'people.offer_check', offerCheckRow(a, { ...own, item: other.item })],
    [
      'candidate',
      'people.named_referee',
      namedRefereeRow(a, { ...own, candidate: other.candidate }),
    ],
    ['candidate', 'people.reference', referenceRow(a, { ...own, candidate: other.candidate })],
    [
      'candidate',
      'people.document',
      documentRow(a, { ...own, candidate: other.candidate }, own.file),
    ],
    [
      'candidate',
      'people.monitoring_response',
      monitoringRow(a, { ...own, candidate: other.candidate }),
    ],
    ['candidate', 'people.notice', noticeRow(a, { ...own, candidate: other.candidate })],
  ];

  it('refuse each reference to another tenant', async () => {
    for (const [kind, table, row] of cases()) {
      expect(
        await insertOutcome('app_api', a, table, { ...row }),
        `${table} with B's ${kind}`,
      ).toBe('23503');
    }
  });
});
