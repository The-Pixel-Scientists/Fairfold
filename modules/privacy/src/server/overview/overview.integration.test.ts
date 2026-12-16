// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The data protection overview against the test database, as app_api in a
// tenant's transaction: requests counted by days left on their clock,
// breaches by the step they wait for, DPIA reviews coming up, consent month
// by month from party's records, and nothing from another tenant.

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
import { partyConsentCounts } from '../../../../party/src/server/index.ts';
import {
  addFixture,
  as,
  closeDatabase,
  deps,
  openDatabase,
  type Fixture,
} from '../harness.integration.test.ts';
import { overviewHandlers } from './handlers.ts';

const overview = overviewHandlers({ ...deps, consent: partyConsentCounts });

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
    const told = await breach({});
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

    const consent = (person: string, channel: string, state: string, recorded_at: string) =>
      insertRow(client, 'party.consent', {
        tenant_id: a.tenant.id,
        person_id: person,
        purpose: 'future_funding',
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

  it('puts each breach on the step it waits for, with those whose 72 hours still run', async () => {
    const { result } = await as(a, a.member, (tx, context) =>
      overview.getBreachOverview({ tx, context, input: {} }),
    );
    expect(result.steps).toEqual({ assess: 1, tell_ico: 1, tell_people: 0, done: 1 });
    expect(result.clockRunning).toEqual([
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

  it('counts consent given, withdrawn and held month by month, and held now by channel', async () => {
    const { result } = await as(a, a.member, (tx, context) =>
      overview.getConsentOverview({ tx, context, input: {} }),
    );
    expect(result.months).toHaveLength(12);
    expect(result.months.slice(-3)).toEqual([
      { month: '2026-09', given: 1, withdrawn: 0, holding: 1 },
      { month: '2026-10', given: 2, withdrawn: 0, holding: 2 },
      { month: '2026-11', given: 0, withdrawn: 1, holding: 1 },
    ]);
    expect(result.channels).toEqual({ email: 1, sms: 0, phone: 0, post: 1 });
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
