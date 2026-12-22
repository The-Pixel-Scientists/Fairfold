// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Communications' warehouse contribution (#370), against the test database:
// one tenant's mailings, stories and events and no other's, read alike by a
// report and by a feed, with who was written to or came left out.

import { beforeAll, describe, expect, it } from 'vitest';

import {
  addEngageParts,
  deliveryRow,
  type EngageParts,
} from '../../../../packages/db/test/engage/fixtures.ts';
import { addOrganisation } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { readAsFeed, readAsReport } from '../../../../packages/db/test/warehouse.ts';
import { engageWarehouse } from './warehouse.ts';

interface Fixture extends EngageParts {
  readonly tenant: TestTenant;
  readonly organisation: string;
  readonly story: string;
  readonly event: string;
}

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const parts = await addEngageParts(client, tenant);
    const { member, person, mailing } = parts;
    const by = { tenant_id: tenant.id, created_by: member, updated_by: member };
    const organisation = await addOrganisation(client, tenant);
    await insertRow(
      client,
      'engage.delivery',
      deliveryRow(tenant, mailing, person, {
        state: 'skipped',
        code: 'no_consent',
        attempted_at: '2026-11-02T10:00:00Z',
      }),
    );
    const story = await insertRow(client, 'engage.story', {
      ...by,
      title: 'Synthetic story of somebody',
      body: 'Synthetic words.',
    });
    const event = await insertRow(client, 'engage.event', {
      ...by,
      title: 'Synthetic convening',
      kind: 'convening',
      starts_on: '2027-03-01',
      place: 'Synthetic hall',
      capacity: 40,
    });
    await insertRow(client, 'engage.event_attendee', {
      ...by,
      event_id: event,
      person_id: person,
      organisation_id: organisation,
      status: 'registered',
    });
    return { ...parts, tenant, organisation, story, event };
  });
}

let a: Fixture;
let b: Fixture;

beforeAll(async () => {
  [a, b] = await Promise.all([addFixture(), addFixture()]);
}, 60_000);

describe('engageWarehouse', { timeout: 60_000 }, () => {
  it("reads the tenant's own communications, counting people without saying who", async () => {
    const rows = await readAsReport(engageWarehouse, a.tenant.id);

    expect(rows['engage_mailing']).toEqual([
      expect.objectContaining({
        id: a.mailing,
        purpose: 'future_funding',
        audience_kind: 'everyone',
        status: 'queued',
        completed_at: null,
      }),
    ]);
    expect(rows['engage_delivery']).toEqual([
      {
        id: expect.any(String) as string,
        mailing_id: a.mailing,
        status: 'skipped',
        reason: 'no_consent',
        attempted_at: '2026-11-02T10:00:00.000Z',
      },
    ]);
    expect(rows['engage_story']).toEqual([
      expect.objectContaining({ id: a.story, status: 'draft', published_at: null }),
    ]);
    expect(rows['engage_event']).toEqual([
      {
        id: a.event,
        title: 'Synthetic convening',
        kind: 'convening',
        programme_id: null,
        starts_on: '2027-03-01',
        ends_on: null,
        capacity: 40,
        cancelled_at: null,
      },
    ]);
    expect(rows['engage_event_attendee']).toEqual([
      expect.objectContaining({
        event_id: a.event,
        starts_on: '2027-03-01',
        organisation_id: a.organisation,
        status: 'registered',
        source: 'staff',
      }),
    ]);

    const text = JSON.stringify(rows);
    for (const kept of [
      'Synthetic subject',
      'Synthetic message',
      'somebody',
      'Synthetic words',
      'Synthetic hall',
      a.person,
      a.member,
    ]) {
      expect(text).not.toContain(kept);
    }
    for (const theirs of [b.mailing, b.story, b.event]) expect(text).not.toContain(theirs);
  });

  it('reads the same as app_warehouse, which a feed runs as', async () => {
    expect(await readAsFeed(engageWarehouse, a.tenant.id)).toEqual(
      await readAsReport(engageWarehouse, a.tenant.id),
    );
  });
});
