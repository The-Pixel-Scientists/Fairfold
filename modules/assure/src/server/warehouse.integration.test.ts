// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Due Diligence's warehouse contribution (#370), against the test database:
// one tenant's checks and no other's, read alike by a report and by a feed,
// the newest marked where there are several, and no name, answer or finding.

import { beforeAll, describe, expect, it } from 'vitest';

import {
  addChecklist,
  addList,
  addMatch,
  addPerson,
  addSnapshot,
  addVisit,
  ANSWER_TEXT,
  FINDINGS,
  responseRow,
  runRow,
  SCREENED_NAME,
} from '../../../../packages/db/test/assure/fixtures.ts';
import { addApplication } from '../../../../packages/db/test/grants/application-fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { readAsFeed, readAsReport } from '../../../../packages/db/test/warehouse.ts';
import { assureWarehouse } from './warehouse.ts';

const decisionRow = (
  tenant: TestTenant,
  match: string,
  member: string,
  outcome: string,
  reason: string,
) => ({
  tenant_id: tenant.id,
  match_id: match,
  outcome,
  reason_code: reason,
  decided_by: member,
});

const ratingRow = (tenant: TestTenant, organisation: string, member: string, rating: string) => ({
  tenant_id: tenant.id,
  organisation_id: organisation,
  rating,
  signals: '{size}',
  rated_by: member,
});

/** One of everything, then, in a later transaction since the database sets the times, a newer decision and rating. */
async function addFixture(tenant: TestTenant, list: string) {
  const added = await asMigratorIn(tenant.id, async (client) => {
    const { member, organisation, visit } = await addVisit(client, tenant);
    const person = await addPerson(client, tenant);
    const { party, run, match } = await addMatch(client, tenant, list);
    await insertRow(
      client,
      'assure.match_decision',
      decisionRow(tenant, match, member, 'needs_information', 'details_missing'),
    );
    await insertRow(client, 'assure.screening_run', runRow(tenant, person));
    const checklist = await addChecklist(client, tenant, 'Synthetic governance checks');
    const { id: application } = await addApplication(client, tenant);
    await insertRow(
      client,
      'assure.checklist_response',
      responseRow(tenant, application, checklist),
    );
    await insertRow(
      client,
      'assure.organisation_rating',
      ratingRow(tenant, organisation, member, 'high'),
    );
    await insertRow(client, 'assure.organisation_income', {
      tenant_id: tenant.id,
      organisation_id: organisation,
      income_minor: 12_000_000,
      currency: 'GBP',
      year_end: '2026-03-31',
      source: 'annual_accounts',
      entered_by: member,
    });
    await addSnapshot(client, tenant);
    return {
      tenant,
      member,
      organisation,
      visit,
      person,
      party,
      run,
      match,
      checklist,
      application,
    };
  });
  await asMigratorIn(tenant.id, async (client) => {
    const { match, member, organisation } = added;
    await insertRow(
      client,
      'assure.match_decision',
      decisionRow(tenant, match, member, 'not_a_match', 'different_name'),
    );
    await insertRow(
      client,
      'assure.organisation_rating',
      ratingRow(tenant, organisation, member, 'low'),
    );
  });
  return added;
}

type Fixture = Awaited<ReturnType<typeof addFixture>>;
let a: Fixture;
let b: Fixture;

beforeAll(async () => {
  const tenant = await createTestTenant();
  const other = await createTestTenant();
  // Reference lists are nobody's: they go in before any tenant's rows (see addMatch).
  const list = await asMigratorIn(tenant.id, (client) => addList(client));
  a = await addFixture(tenant, list);
  b = await addFixture(other, list);
}, 60_000);

describe('assureWarehouse', { timeout: 60_000 }, () => {
  it("reads the tenant's own checks, with the newest decision and rating", async () => {
    const rows = await readAsReport(assureWarehouse, a.tenant.id);

    expect(rows['assure_register_check']).toEqual([
      expect.objectContaining({ outcome: 'found', latest: true }),
    ]);
    const screenings = rows['assure_screening'] ?? [];
    expect(screenings).toHaveLength(2);
    expect(screenings.find((row) => row['id'] === a.run)).toMatchObject({
      party_kind: 'organisation',
      organisation_id: a.party,
      trigger: 'submission',
      status: 'queued',
      completed_at: null,
    });
    expect(screenings.find((row) => row['id'] !== a.run)).toMatchObject({
      party_kind: 'person',
      organisation_id: null,
    });
    expect(rows['assure_screening_match']).toEqual([
      {
        id: a.match,
        screening_id: a.run,
        raised_at: expect.any(String) as string,
        outcome: 'not_a_match',
        reason: 'different_name',
        decided_at: expect.any(String) as string,
      },
    ]);
    expect(rows['assure_checklist']).toEqual([
      expect.objectContaining({ id: a.checklist.checklist, name: 'Synthetic governance checks' }),
    ]);
    expect(rows['assure_checklist_response']).toEqual([
      expect.objectContaining({
        checklist_id: a.checklist.checklist,
        application_id: a.application,
        completed_at: null,
      }),
    ]);
    expect(rows['assure_visit']).toEqual([
      {
        id: a.visit,
        organisation_id: a.organisation,
        application_id: null,
        visited_on: '2026-11-02',
        visit_type: 'in_person',
        planned: false,
      },
    ]);
    expect(rows['assure_rating']?.map(({ rating, latest }) => [rating, latest])).toEqual([
      ['high', false],
      ['low', true],
    ]);
    expect(rows['assure_income']).toEqual([
      expect.objectContaining({
        organisation_id: a.organisation,
        income_minor: 12_000_000,
        year_end: '2026-03-31',
        source: 'annual_accounts',
      }),
    ]);

    const text = JSON.stringify(rows);
    for (const kept of [
      SCREENED_NAME,
      'Invented Listed Entity',
      ANSWER_TEXT,
      FINDINGS,
      a.person,
      a.member,
      a.checklist.member,
    ]) {
      expect(text).not.toContain(kept);
    }
    for (const theirs of [b.organisation, b.match, b.visit]) expect(text).not.toContain(theirs);
  });

  it('reads the same as app_warehouse, which a feed runs as', async () => {
    expect(await readAsFeed(assureWarehouse, a.tenant.id)).toEqual(
      await readAsReport(assureWarehouse, a.tenant.id),
    );
  });
});
