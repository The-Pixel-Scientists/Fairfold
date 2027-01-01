// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Ratings and scorecards (ADRs 0126 and 0127, migration 0544), through the
// whole API against the test database, as app_api. A grant's rating comes
// from its own records and the organisation's thresholds; staff set one by
// hand with a reason until a day; and every count on the scorecard is the
// count of the grants the register lists with the same filters.

import { staleProblem } from '@pixel-scientists/domain/api';
import {
  ratingMessages,
  shippedRules,
  type GrantRegister,
  type SavedRatingRules,
  type Scorecard,
  type SubmissionRating,
} from '@pixel-scientists/grants/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { addErasureRequest, callAs, ERASE } from '../../../packages/db/test/erasure/fixtures.ts';
import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { accepted, startDecisionsApi, type DecisionsApi } from './decisions-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { expectOlderCopyRefused } from './submission-copies.ts';

vi.setConfig({ testTimeout: 60_000 });

const RULES = '/console/rating-rules';
const DAY = 24 * 60 * 60 * 1000;

let t: DecisionsApi;

beforeAll(async () => {
  t = await startDecisionsApi('41597');
}, 60_000);

afterEach(async () => {
  await t.rows('DELETE FROM grants.rating_setting WHERE tenant_id = $1', [t.tenantA.id]);
});

afterAll(async () => {
  await t.close();
});

/** The day `days` from today, in the tenant's time zone, which is London. */
const inDays = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(Date.now() + days * DAY);

const ratingPath = (id: string) => `/console/submissions/${id}/rating`;

/** A live grant with one payment that was due `late` days ago. */
async function liveGrant(late: number) {
  const round = await t.reviewRound();
  const id = await t.submission(round);
  await t.recorded(id, accepted(15_000));
  await answer(
    t.send(t.managerA, 'PUT', `/console/submissions/${id}/payments`, {
      payments: [
        { dueOn: inDays(-late), amountMinor: 1_500_000, basis: 'liability', paidOn: null },
      ],
    }),
  );
  await answer(t.release(round.open.round.id));
  return { id, programmeId: round.open.programmeId };
}

const read = (id: string) => answer<SubmissionRating>(t.send(t.managerA, 'GET', ratingPath(id)));

const scorecard = (programmeId: string) =>
  answer<Scorecard>(t.send(t.managerA, 'GET', `/console/scorecard?programme=${programmeId}`));

const listed = async (query: string) =>
  answer<GrantRegister>(t.send(t.managerA, 'GET', `/console/grants?${query}`));

const save = (body: object, openedAt?: string) =>
  t.send(
    t.managerA,
    'PUT',
    RULES,
    body,
    'console',
    null,
    undefined,
    openedAt === undefined ? {} : { 'opened-at': openedAt },
  );

describe("a grant's rating", () => {
  it('comes from its records, says why, and moves with the thresholds', async () => {
    const { id } = await liveGrant(10);
    const { current } = await read(id);
    expect(current).toMatchObject({ rating: 'amber', workedOut: 'amber', byHand: null });
    expect(current?.checks.find(({ check }) => check === 'payments')).toEqual({
      check: 'payments',
      rating: 'amber',
      words: '1 payment is 10 days late',
    });

    const payments = { on: true, amber: 2, red: 10 };
    await answer(save({ ...shippedRules, checks: { ...shippedRules.checks, payments } }));
    expect((await read(id)).current?.rating).toBe('red');
    const off = { on: false, amber: 2, red: 10 };
    await answer(save({ ...shippedRules, checks: { ...shippedRules.checks, payments: off } }));
    expect((await read(id)).current?.rating).toBeNull();
  });

  it('is set by hand with a reason until a day, and given back', async () => {
    const { id, programmeId } = await liveGrant(0);
    const set = (body: object) => t.send(t.managerA, 'PUT', ratingPath(id), body);
    const red = { rating: 'red', reason: 'Synthetic: the lead has left.', until: inDays(30) };
    expect(await answer<SubmissionRating>(set(red))).toMatchObject({
      current: { rating: 'red', workedOut: 'green', byHand: { reason: red.reason } },
    });
    const [row] = (await listed(`programme=${programmeId}`)).grants;
    expect(row?.rating).toEqual({ rating: 'red', reasons: [red.reason], byHand: true });
    expect((await scorecard(programmeId)).all.counts.red).toBe(1);

    // A second press of the same button changes nothing.
    expect((await answer<SubmissionRating>(set(red))).history).toHaveLength(1);

    // Another in its place ends the first, and going back twice changes nothing.
    await answer(set({ ...red, rating: 'amber' }));
    await answer(t.send(t.managerA, 'DELETE', ratingPath(id)));
    const after = await answer<SubmissionRating>(t.send(t.managerA, 'DELETE', ratingPath(id)));
    expect(after.current).toMatchObject({ rating: 'green', byHand: null });
    expect(after.history.map(({ rating, endedAt }) => [rating, endedAt !== null])).toEqual([
      ['amber', true],
      ['red', true],
    ]);

    const events = [
      ...(await t.events<{ changes: object }>('grants.application.rating_set', [id])),
      ...(await t.events<{ changes: object }>('grants.application.rating_cleared', [id])),
    ];
    expect(events).toHaveLength(3);
    expect(JSON.stringify(events)).not.toContain('Synthetic');
  });

  it('refuses one set from an older copy, and notices one given back', async () => {
    const { id } = await liveGrant(0);
    const set = (rating: string) => ({
      rating,
      reason: 'Synthetic reason.',
      until: inDays(30),
    });
    const url = ratingPath(id);
    await expectOlderCopyRefused(t, {
      member: t.managerA,
      url,
      bodies: [set('red'), set('amber')],
    });
    const { updatedAt } = await read(id);
    await answer(t.send(t.managerA, 'DELETE', url));
    const late = await t.send(t.managerA, 'PUT', url, set('red'), 'console', null, undefined, {
      'opened-at': updatedAt ?? '',
    });
    expect(late.statusCode, late.body).toBe(409);
    expect((await read(id)).current?.byHand).toBeNull();
  });

  it('counts by hand only to its last day', async () => {
    const { id } = await liveGrant(0);
    const red = { rating: 'red', reason: 'Synthetic reason.', until: inDays(0) };
    const set = await answer<SubmissionRating>(t.send(t.managerA, 'PUT', ratingPath(id), red));
    expect(set.current?.rating).toBe('red');
    await t.rows('UPDATE grants.rating_by_hand SET until_on = $2 WHERE application_id = $1', [
      id,
      inDays(-1),
    ]);
    const after = await read(id);
    expect(after.current).toMatchObject({ rating: 'green', byHand: null });
    expect(after.history).toHaveLength(1);

    // It had already stopped counting, so nobody ended it, and going back is not on record.
    const gone = await answer<SubmissionRating>(t.send(t.managerA, 'DELETE', ratingPath(id)));
    expect(gone.history.map(({ endedAt }) => endedAt)).toEqual([null]);
    expect(await t.events('grants.application.rating_cleared', [id])).toEqual([]);
  });

  it('puts it on record when one is taken off a grant that has since closed', async () => {
    const { id } = await liveGrant(0);
    const red = { rating: 'red', reason: 'Synthetic reason.', until: inDays(30) };
    await answer(t.send(t.managerA, 'PUT', ratingPath(id), red));
    await t.rows(
      `INSERT INTO grants.closeout (tenant_id, application_id, award_minor, paid_minor,
                                    released_minor, underspend_minor, closed_by)
       SELECT tenant_id, application_id, 1500000, 1500000, 0, 0, created_by
         FROM grants.rating_by_hand WHERE application_id = $1`,
      [id],
    );
    expect((await read(id)).current).toBeNull();
    const gone = await answer<SubmissionRating>(t.send(t.managerA, 'DELETE', ratingPath(id)));
    expect(gone.history.map(({ endedAt }) => endedAt !== null)).toEqual([true]);
    expect(await t.events('grants.application.rating_cleared', [id])).toHaveLength(1);
  });

  it('calls a payment late once Payments has cancelled it, and not while Payments has it', async () => {
    const { id } = await liveGrant(40);
    // Sent, with no request in Payments: that is one it cancelled.
    await t.rows(
      'UPDATE grants.payment SET requested_at = now(), requested_by = created_by WHERE application_id = $1',
      [id],
    );
    expect((await read(id)).current).toMatchObject({ rating: 'red' });
  });

  it('refuses a day gone by or too far off, a grant that is not live, and a reviewer', async () => {
    const { id } = await liveGrant(0);
    const body = { rating: 'red', reason: 'Synthetic reason.' };
    const set = (who: typeof t.managerA, submissionId: string, until: string) =>
      t.send(who, 'PUT', ratingPath(submissionId), { ...body, until });
    for (const [until, message] of [
      [inDays(-1), ratingMessages.untilPast],
      [inDays(400), ratingMessages.untilFar],
    ] as const) {
      const refused = await set(t.managerA, id, until);
      expect(refused.statusCode).toBe(400);
      expect(refused.json<Problem>().errors).toEqual([{ field: 'body.until', message }]);
    }
    const undecided = await t.submission(await t.reviewRound());
    expect(await read(undecided)).toMatchObject({ current: null, history: [] });
    const early = await set(t.managerA, undecided, inDays(1));
    expect(early.statusCode).toBe(409);
    expect(early.json<Problem>().detail).toBe(ratingMessages.notLive);

    expect((await set(t.reviewerA, id, inDays(1))).statusCode).toBe(403);
    for (const path of [ratingPath(id), RULES, '/console/scorecard']) {
      expect((await t.send(t.reviewerA, 'GET', path)).statusCode).toBe(403);
    }
  });
});

describe('the scorecard', () => {
  it('counts the grants the register lists with the same filters', async () => {
    const { programmeId } = await liveGrant(40);
    await liveGrant(10);
    const all = await answer<Scorecard>(t.send(t.managerA, 'GET', '/console/scorecard'));
    expect(all.programmes.length).toBeGreaterThan(1);
    expect(all.months).toHaveLength(12);
    expect(all.months.at(-1)).toMatchObject({ day: all.today, ...all.all.counts });

    for (const row of [all.all, ...all.programmes.filter(({ id }) => id === programmeId)]) {
      const query = `status=live${row.id === null ? '' : `&programme=${row.id}`}`;
      const { totals } = await listed(query);
      expect(totals).toMatchObject({
        live: row.live,
        awardedMinor: row.awardedMinor,
        paidMinor: row.paidMinor,
      });
      for (const [rating, count] of Object.entries(row.counts)) {
        expect((await listed(`${query}&rating=${rating}`)).totals.grants, rating).toBe(count);
      }
      for (const { check, amber, red } of row.checks) {
        expect((await listed(`${query}&check=${check}`)).totals.grants, check).toBe(amber + red);
      }
    }

    const { all: one, programmes } = await scorecard(programmeId);
    expect(programmes).toHaveLength(1);
    expect(one).toMatchObject({ live: 1, rating: 'red', counts: { red: 1 } });
    expect(one.measures.find(({ measure }) => measure === 'payments_on_time')).toMatchObject({
      rating: 'red',
      value: 0,
      words: '0 of 1 payment',
    });
    const late = (await listed(`programme=${programmeId}&check=payments`)).grants[0]?.rating;
    expect(late).toEqual({
      rating: 'red',
      reasons: ['1 payment is 40 days late'],
      byHand: false,
    });
    // The figure's own list says what each grant adds to it.
    const behind = await listed(`programme=${programmeId}&measure=payments_on_time`);
    expect(behind.grants.map(({ rating }) => rating?.reasons)).toEqual([
      ['0 of 1 payment on time in the last 12 months'],
    ]);
    const reports = await listed(`programme=${programmeId}&measure=reports_on_time`);
    expect(reports.totals.grants).toBe(0);
  });
});

describe('the rating rules', () => {
  it('ship, save with an audit entry, and refuse a stale save', async () => {
    const shipped = await answer<SavedRatingRules>(t.send(t.managerA, 'GET', RULES));
    expect(shipped).toEqual({ ...shippedRules, updatedAt: null });
    const measures = { ...shippedRules.measures, on_track: { on: true, amber: 90, red: 50 } };
    const saved = await answer<SavedRatingRules>(save({ ...shippedRules, measures }));
    expect(saved.measures.on_track).toEqual({ on: true, amber: 90, red: 50 });
    const [event] = await t.rows<{ changes: object }>(
      `SELECT changes FROM app.audit_event
        WHERE action = 'grants.rating_setting.changed' AND tenant_id = $1
        ORDER BY occurred_at DESC, id DESC LIMIT 1`,
      [t.tenantA.id],
    );
    expect(JSON.stringify(event?.changes)).toContain('90');

    await answer(save({ ...shippedRules, measures: { ...measures } }));
    const stale = await answer<Problem>(save(shippedRules, saved.updatedAt ?? undefined), 409);
    expect(stale).toMatchObject({ type: staleProblem.type });
  });
});

describe('a grant whose applicant was erased', () => {
  it('keeps its worked-out rating, and takes no reason', async () => {
    const { id } = await liveGrant(0);
    // Somebody with no account applied, as a colleague's membership must go before they do.
    const [person, request] = await asMigratorIn(t.tenantA.id, async (client) => {
      const applicant = await addPerson(client, t.tenantA);
      const { rows } = await client.query<{ member: string }>(
        `UPDATE grants.application SET applicant_person_id = $2 WHERE id = $1
         RETURNING (SELECT max(p.created_by::text) FROM grants.payment p
                     WHERE p.application_id = $1) AS member`,
        [id, applicant],
      );
      const member = rows[0]?.member ?? '';
      return [applicant, await addErasureRequest(client, t.tenantA, member, applicant)];
    });
    expect(await callAs('app_worker', t.tenantA, ERASE, [person, request])).toHaveProperty('row');

    const red = { rating: 'red', reason: 'Synthetic reason.', until: inDays(30) };
    const refused = await t.send(t.managerA, 'PUT', ratingPath(id), red);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<Problem>().detail).toBe(ratingMessages.erased);
    expect((await read(id)).current?.rating).toBe('green');
  });
});
