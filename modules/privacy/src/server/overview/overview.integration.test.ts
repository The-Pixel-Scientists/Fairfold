// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The data protection overview against the test database, as app_api in a
// tenant's transaction: requests counted by days left on their clock,
// breaches by the step they wait for, DPIA reviews coming up, consent month
// by month for each of the funder's purposes from party's records (#289), and
// nothing from another tenant.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addPerson } from '../../../../../packages/db/test/party/fixtures.ts';
import {
  assessmentRow,
  breachRow,
  dpiaRow,
  eventRow,
  requestRow,
} from '../../../../../packages/db/test/privacy/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../../../packages/db/test/tenants.ts';
import { consentPurposesIn, partyConsentCounts } from '../../../../party/src/server/index.ts';
import {
  addFixture,
  as,
  closeDatabase,
  deps,
  openDatabase,
  type Fixture,
} from '../harness.integration.test.ts';
import { overviewHandlers } from './handlers.ts';

const overview = overviewHandlers({
  ...deps,
  consent: { ...partyConsentCounts, purposes: consentPurposesIn },
});

let a: Fixture;
let b: Fixture;
const ids: Record<string, string> = {};

beforeAll(async () => {
  openDatabase();
  a = await addFixture();
  b = await addFixture();
  // The harness's clock is 18 November 2026, noon.
  await asMigratorIn(a.tenant.id, async (client) => {
    const request = (change: Record<string, unknown>) =>
      insertRow(client, 'privacy.rights_request', requestRow(a.tenant, a.person, a.member, change));
    ids['overdue'] = await request({ kind: 'erasure', due_on: '2026-11-10' });
    ids['week'] = await request({ due_on: '2026-11-20' });
    await request({ due_on: '2026-12-10' });
    await request({ due_on: '2027-02-01', clock_state: 'extended' });
    await request({ clock_state: 'paused', due_on: null });
    const closed = await request({ clock_state: 'closed', due_on: '2026-11-05' });
    await insertRow(
      client,
      'privacy.request_clock_event',
      eventRow(a.tenant, closed, a.member, {
        kind: 'closed',
        occurred_on: '2026-11-04',
        reason_code: 'completed',
      }),
    );

    const breach = (change: Record<string, unknown>) =>
      insertRow(client, 'privacy.breach', breachRow(a.tenant, a.member, change));
    ids['fresh'] = await breach({
      became_aware_at: '2026-11-17T12:00:00Z',
      discovered_at: '2026-11-17T11:00:00Z',
    });
    const told = await breach({
      became_aware_at: '2026-11-08T12:00:00Z',
      discovered_at: '2026-11-08T11:00:00Z',
    });
    ids['late'] = told;
    await insertRow(client, 'privacy.breach_assessment', assessmentRow(a.tenant, told, a.member));
    const unlikely = await breach({});
    await insertRow(
      client,
      'privacy.breach_assessment',
      assessmentRow(a.tenant, unlikely, a.member, { risk_level: 'unlikely', notify_ico: false }),
    );

    await insertRow(client, 'privacy.dpia', dpiaRow(a.tenant, a.member));
    const signed = (review_on: string) =>
      insertRow(
        client,
        'privacy.dpia',
        dpiaRow(a.tenant, a.member, {
          status: 'signed_off',
          signed_off_by: a.member,
          signed_off_at: '2026-01-01T10:00:00Z',
          review_on,
        }),
      );
    ids['review'] = await signed('2026-12-01');
    await signed('2027-06-01');

    await client.query('UPDATE app.tenant SET consent_purposes = $1 WHERE id = $2', [
      {
        purposes: [
          {
            key: 'future_funding',
            label: 'Future funding opportunities',
            description: 'News about future funding rounds',
            archived: false,
          },
          {
            key: 'events',
            label: 'Events and workshops',
            description: 'Invitations to events',
            archived: false,
          },
        ],
      },
      a.tenant.id,
    ]);
    const consent = (
      person: string,
      channel: string,
      state: string,
      recorded_at: string,
      purpose = 'future_funding',
    ) =>
      insertRow(client, 'party.consent', {
        tenant_id: a.tenant.id,
        person_id: person,
        purpose,
        channel,
        state,
        privacy_notice_version: 'v1',
        source: 'staff',
        recorded_by: a.member,
        recorded_at,
      });
    const other = await addPerson(client, a.tenant);
    await consent(a.person, 'email', 'given', '2026-09-10T10:00:00Z');
    await consent(a.person, 'post', 'given', '2026-10-10T10:00:00Z');
    await consent(other, 'email', 'given', '2026-10-12T10:00:00Z');
    await consent(other, 'email', 'withdrawn', '2026-11-02T10:00:00Z');
    await consent(a.person, 'email', 'given', '2026-11-05T10:00:00Z', 'events');
  });
  await asMigratorIn(b.tenant.id, (client) =>
    insertRow(client, 'privacy.rights_request', requestRow(b.tenant, b.person, b.member)),
  );
}, 60_000);

afterAll(closeDatabase);

describe('the data protection overview', () => {
  it('counts open requests by days left, soonest first, and those closed in 90 days', async () => {
    const { result, events } = await as(a, a.member, (tx, context) =>
      overview.getRequestOverview({ tx, context, input: {} }),
    );
    expect(result).toMatchObject({
      open: 5,
      overdue: 1,
      dueThisWeek: 1,
      dueThisMonth: 1,
      dueLater: 1,
      paused: 1,
      closedLast90Days: 1,
    });
    expect(result.soonest.slice(0, 2)).toEqual([
      { id: ids['overdue'], kind: 'erasure', dueOn: '2026-11-10', daysLeft: -8 },
      { id: ids['week'], kind: 'access', dueOn: '2026-11-20', daysLeft: 2 },
    ]);
    expect(events).toEqual([]);
  });

  it('puts each breach on the step it waits for, with those the ICO may still need to hear of', async () => {
    const { result } = await as(a, a.member, (tx, context) =>
      overview.getBreachOverview({ tx, context, input: {} }),
    );
    expect(result.steps).toEqual({ assess: 1, tell_ico: 1, tell_people: 0, done: 1 });
    expect(result.clockRunning).toEqual([
      // Past its 72 hours with nobody told, so it comes first.
      {
        id: ids['late'],
        becameAwareAt: '2026-11-08T12:00:00.000Z',
        step: 'tell_ico',
        hoursRemaining: -168,
      },
      {
        id: ids['fresh'],
        becameAwareAt: '2026-11-17T12:00:00.000Z',
        step: 'assess',
        hoursRemaining: 48,
      },
    ]);
  });

  it('counts DPIAs by status, with reviews due within 60 days', async () => {
    const { result } = await as(a, a.member, (tx, context) =>
      overview.getDpiaOverview({ tx, context, input: {} }),
    );
    expect(result.statuses).toEqual({ draft: 1, in_review: 0, signed_off: 2, review_due: 0 });
    expect(result.reviews).toEqual([
      { id: ids['review'], title: 'Synthetic DPIA', reviewOn: '2026-12-01', daysLeft: 13 },
    ]);
  });

  it('counts people who started and stopped holding consent, so the months add up', async () => {
    const { result } = await as(a, a.member, (tx, context) =>
      overview.getConsentOverview({ tx, context, input: {} }),
    );
    expect(result.purpose).toBe('future_funding');
    expect(result.purposes).toEqual([
      { key: 'future_funding', label: 'Future funding opportunities', archived: false },
      { key: 'events', label: 'Events and workshops', archived: false },
    ]);
    expect(result.months).toHaveLength(12);
    // A second channel for someone already holding is not a new person, and a
    // withdrawal on the only channel someone held is one person stopping.
    expect(result.months.slice(-3)).toEqual([
      { month: '2026-09', started: 1, stopped: 0, holding: 1 },
      { month: '2026-10', started: 1, stopped: 0, holding: 2 },
      { month: '2026-11', started: 0, stopped: 1, holding: 1 },
    ]);
    expect(result.channels).toEqual({ email: 1, sms: 0, phone: 0, post: 1 });
  });

  it('counts the purpose asked for, and the first in use when the key is not one of them', async () => {
    const events = await as(a, a.member, (tx, context) =>
      overview.getConsentOverview({ tx, context, input: { query: { purpose: 'events' } } }),
    );
    expect(events.result.purpose).toBe('events');
    expect(events.result.months.at(-1)).toEqual({
      month: '2026-11',
      started: 1,
      stopped: 0,
      holding: 1,
    });
    expect(events.result.channels).toEqual({ email: 1, sms: 0, phone: 0, post: 0 });
    const unknown = await as(a, a.member, (tx, context) =>
      overview.getConsentOverview({ tx, context, input: { query: { purpose: 'newsletter' } } }),
    );
    expect(unknown.result.purpose).toBe('future_funding');
  });

  it('counts only the tenant’s own records', async () => {
    const { result } = await as(b, b.member, (tx, context) =>
      overview.getRequestOverview({ tx, context, input: {} }),
    );
    expect(result.open).toBe(1);
    const consent = await as(b, b.member, (tx, context) =>
      overview.getConsentOverview({ tx, context, input: {} }),
    );
    expect(consent.result.channels).toEqual({ email: 0, sms: 0, phone: 0, post: 0 });
  });
});
