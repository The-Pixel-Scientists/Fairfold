// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Data Protection's warehouse contribution (#370), against the test
// database: one tenant's requests, breaches and register and no other's,
// read alike by a report and by a feed, each breach at its newest
// assessment, and never whose request it was or what was written.

import { beforeAll, describe, expect, it } from 'vitest';

import {
  addPrivacyParts,
  assessmentRow,
  breachRow,
  eventRow,
  requestRow,
  SUMMARY,
  type PrivacyParts,
} from '../../../../packages/db/test/privacy/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { readAsFeed, readAsReport } from '../../../../packages/db/test/warehouse.ts';
import { privacyWarehouse } from './warehouse.ts';

interface Fixture extends PrivacyParts {
  readonly tenant: TestTenant;
  readonly late: string;
  readonly told: string;
}

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  const added = await asMigratorIn(tenant.id, async (client) => {
    const parts = await addPrivacyParts(client, tenant);
    const { member, person, breach } = parts;
    const late = await insertRow(
      client,
      'privacy.rights_request',
      requestRow(tenant, person, member, { kind: 'erasure', clock_state: 'closed' }),
    );
    await insertRow(
      client,
      'privacy.request_clock_event',
      eventRow(tenant, late, member, {
        kind: 'closed',
        occurred_on: '2026-12-09',
        reason_code: 'completed',
      }),
    );
    await insertRow(
      client,
      'privacy.breach_assessment',
      assessmentRow(tenant, breach, member, { risk_level: 'unlikely', notify_ico: false }),
    );
    const told = await insertRow(
      client,
      'privacy.breach',
      breachRow(tenant, member, {
        approx_subjects: 40,
        ico_notified_at: '2026-11-05T09:00:00Z',
        ico_reference: 'IC-SYNTHETIC-1',
        ico_recorded_by: member,
        ico_recorded_at: '2026-11-05T09:30:00Z',
      }),
    );
    return { ...parts, tenant, late, told };
  });
  // Later, in its own transaction: the database sets the time of an assessment.
  await asMigratorIn(tenant.id, (client) =>
    insertRow(
      client,
      'privacy.breach_assessment',
      assessmentRow(tenant, added.breach, added.member, {
        risk_level: 'high_risk',
        notify_subjects: true,
      }),
    ),
  );
  return added;
}

let a: Fixture;
let b: Fixture;

beforeAll(async () => {
  [a, b] = await Promise.all([addFixture(), addFixture()]);
}, 60_000);

describe('privacyWarehouse', { timeout: 60_000 }, () => {
  it("reads the tenant's own requests, breaches and register as codes and dates", async () => {
    const rows = await readAsReport(privacyWarehouse, a.tenant.id);
    const row = (table: string, id: string) => rows[table]?.find((each) => each['id'] === id);

    expect(row('privacy_rights_request', a.request)).toEqual({
      id: a.request,
      kind: 'access',
      channel: 'email',
      identity_check: 'not_started',
      status: 'running',
      received_on: '2026-11-02',
      due_on: '2026-12-02',
      closed_on: null,
      outcome: null,
      on_time: null,
    });
    expect(row('privacy_rights_request', a.late)).toMatchObject({
      status: 'closed',
      closed_on: '2026-12-09',
      outcome: 'completed',
      on_time: false,
    });
    expect(row('privacy_breach', a.breach)).toEqual({
      id: a.breach,
      became_aware_at: '2026-11-02T09:00:00.000Z',
      approx_people: null,
      approx_records: null,
      risk_level: 'high_risk',
      ico_needed: true,
      people_needed: true,
      ico_told_at: null,
      ico_on_time: null,
      people_told_at: null,
    });
    // Told at the 72nd hour exactly, and never assessed.
    expect(row('privacy_breach', a.told)).toMatchObject({
      approx_people: 40,
      risk_level: null,
      ico_told_at: '2026-11-05T09:00:00.000Z',
      ico_on_time: true,
    });
    expect(row('privacy_dpia', a.dpia)).toMatchObject({ title: 'Synthetic DPIA', status: 'draft' });
    expect(row('privacy_activity', a.activity)).toMatchObject({
      legal_basis: 'legitimate_interests',
    });
    expect(row('privacy_processor', a.processor)).toMatchObject({
      name: 'Synthetic Hosting Ltd',
      country_code: 'GB',
    });

    const text = JSON.stringify(rows);
    for (const kept of [SUMMARY, 'wrong list', 'IC-SYNTHETIC-1', a.person, a.member]) {
      expect(text).not.toContain(kept);
    }
    for (const theirs of [b.request, b.breach, b.dpia]) expect(text).not.toContain(theirs);
  });

  it('reads the same as app_warehouse, which a feed runs as', async () => {
    expect(await readAsFeed(privacyWarehouse, a.tenant.id)).toEqual(
      await readAsReport(privacyWarehouse, a.tenant.id),
    );
  });
});
