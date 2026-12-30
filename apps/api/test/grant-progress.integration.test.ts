// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How every live grant is doing, through the whole API against the test
// database, as app_api: a grant shows once its decision is released, each
// check counts what is late or waiting on it, a report's answer shows once
// it is sent and never while the grantee is still writing it or putting it
// right, and no grant reaches another funder.

import { randomUUID } from 'node:crypto';

import type { GrantProgress, GrantRegister, Scorecard } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addActor } from './approvals-support.ts';
import { accepted } from './decisions-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer } from './programme-api.ts';
import type { Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41489');
}, 60_000);

afterAll(async () => {
  // A report sent back queues the email to the applicant; no worker runs here.
  await t.rows("DELETE FROM pgboss.job WHERE name = 'grants.message_notification'");
  await t.close();
});

const QUESTION = 'Synthetic question: is the work on track?';

/** `YYYY-MM-DD`, `days` from today in UTC. */
const fromToday = (days: number) =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

const staff = (id: string, tail = '') => `/console/submissions/${id}${tail}`;

const read = (question?: string, member = t.managerA) =>
  answer<GrantProgress>(
    t.send(
      member,
      'GET',
      `/console/grant-progress${question === undefined ? '' : `?${new URLSearchParams({ question }).toString()}`}`,
    ),
  );

const rowOf = (progress: GrantProgress, id: string) =>
  progress.grants.find((grant) => grant.id === id);

const post = (id: string, tail: string, body?: object) =>
  t.send(t.managerA, 'POST', staff(id, tail), body, 'console', null, randomUUID());

const schedule = (id: string, title: string, dueOn: string) =>
  answer<{ id: string }>(post(id, '/progress-reports', { title, dueOn }), 201);

/** The report asks one question with a choice, as a funder's own form would. */
const askQuestion = (reportId: string) =>
  t.rows('UPDATE grants.progress_report SET definition = $2 WHERE id = $1', [
    reportId,
    JSON.stringify({
      sections: [
        {
          id: 's_report',
          title: 'Your report',
          fields: [
            {
              id: 'f_track',
              type: 'single_choice',
              label: QUESTION,
              required: true,
              options: [
                { value: 'yes', label: 'Synthetic yes' },
                { value: 'no', label: 'Synthetic no' },
              ],
              audiences: ['applicant', 'staff'],
              identity: false,
              classification: 'internal',
            },
          ],
        },
      ],
    }),
  ]);

const mine = (id: string, reportId: string, tail: string) =>
  `/portal/applications/${id}/progress-reports/${reportId}${tail}`;

describe('how every grant is doing', () => {
  it('counts what is late or waiting on each live grant, for its own funder alone', async () => {
    const { id, round } = await t.submitted();
    await t.recorded(id, accepted(25_000));
    await answer(
      t.send(t.managerA, 'PUT', staff(id, '/payments'), {
        payments: [
          { dueOn: fromToday(-20), amountMinor: 1_500_000, basis: 'liability', paidOn: null },
          { dueOn: fromToday(200), amountMinor: 1_000_000, basis: 'liability', paidOn: null },
        ],
      }),
    );
    // Not live until the applicant has been told.
    expect(rowOf(await read(), id)).toBeUndefined();
    await answer(t.release(round.open.round.id));
    const nothing = {
      reports_late: 0,
      payments_late: 1,
      conditions_late: 0,
      risks_high: 0,
      past_end: 0,
      reports_to_read: 0,
    };
    expect(rowOf(await read(), id)).toMatchObject({
      awardMinor: 2_500_000,
      paidMinor: 0,
      checks: nothing,
      latestReport: null,
    });
    // Sent to Payments, which has since cancelled it or had it sent back: still not on its way.
    await t.rows(
      `UPDATE grants.payment SET requested_at = now(), requested_by = $3
        WHERE application_id = $1 AND due_on = $2`,
      [id, fromToday(-20), t.managerA.membershipId],
    );
    expect(rowOf(await read(), id)?.checks).toEqual(nothing);

    // The same rating as the register gives it.
    const register = await answer<GrantRegister>(
      t.send(t.managerA, 'GET', '/console/grants?status=live'),
    );
    expect(rowOf(await read(), id)?.rating).toEqual(
      register.grants.find((grant) => grant.id === id)?.rating,
    );

    // A condition on every instalment holds the late one back, so it is the condition that is late.
    await answer(
      t.send(t.managerA, 'PUT', staff(id, '/conditions'), {
        conditions: [{ title: 'Synthetic condition: send the accounts', paymentId: null }],
      }),
    );
    await schedule(id, 'Synthetic late report', fromToday(-3));
    await answer(
      t.send(t.managerA, 'POST', staff(id, '/risks'), {
        category: 'delivery',
        title: 'Synthetic risk',
        review: { likelihood: 4, impact: 4, status: 'open' },
      }),
    );
    await answer(
      t.send(t.managerA, 'POST', staff(id, '/risks'), {
        category: 'delivery',
        title: 'Synthetic lesser risk',
        review: { likelihood: 1, impact: 2, status: 'open' },
      }),
    );
    expect(rowOf(await read(), id)?.checks).toEqual({
      ...nothing,
      reports_late: 1,
      payments_late: 0,
      conditions_late: 1,
      risks_high: 1,
    });
    expect(rowOf(await read(), id)).toMatchObject({
      lateReport: {
        title: 'Synthetic late report',
        dueOn: fromToday(-3),
        sentBackAt: null,
        reminders: 0,
      },
      sentBack: null,
    });

    const other = await answer<GrantProgress>(t.send(t.managerB, 'GET', '/console/grant-progress'));
    expect(rowOf(other, id)).toBeUndefined();
    const applicant = await t.send(t.ann, 'GET', '/console/grant-progress');
    expect(applicant.statusCode).toBeGreaterThanOrEqual(401);
  });

  it('gives an analyst the same figures, and nothing behind them', async () => {
    const { id, round } = await t.submitted();
    await t.recorded(id, accepted(5_000));
    await answer(t.release(round.open.round.id));
    const staffOf = async (role: string): Promise<Member> => {
      const actor = await addActor(t.tenantA, [role]);
      return { ...actor, membershipId: actor.id, app: 'console' };
    };
    const analyst = await staffOf('analyst');

    expect(await read(undefined, analyst)).toEqual(await read());
    for (const path of [
      '/console/grants',
      '/console/submissions',
      staff(id),
      staff(id, '/progress-reports'),
      staff(id, '/rating'),
      '/console/rating-rules',
    ]) {
      expect([path, (await t.send(analyst, 'GET', path)).statusCode]).toEqual([path, 403]);
    }

    // The reason for a rating set by hand was written for those who can open the grant.
    const reason = 'Synthetic reason: their lead has left.';
    await answer(
      t.send(t.managerA, 'PUT', staff(id, '/rating'), {
        rating: 'red',
        reason,
        until: fromToday(30),
      }),
    );
    expect(rowOf(await read(), id)?.rating).toEqual({
      rating: 'red',
      reasons: [reason],
      byHand: true,
    });
    const seen = await read(undefined, analyst);
    expect(rowOf(seen, id)?.rating).toEqual({ rating: 'red', reasons: [], byHand: true });

    // The scorecard counts the same grants for both, and carries no reason to either.
    const card = await answer<Scorecard>(t.send(analyst, 'GET', '/console/scorecard'));
    expect(card).toEqual(await answer(t.send(t.managerA, 'GET', '/console/scorecard')));
    expect(card.all.live).toBe(seen.grants.length);
    expect(card.all.counts.red).toBe(
      seen.grants.filter(({ rating }) => rating.rating === 'red').length,
    );
    expect(JSON.stringify([seen, card])).not.toContain(reason);

    const reviewer = await staffOf('reviewer');
    expect((await t.send(reviewer, 'GET', '/console/grant-progress')).statusCode).toBe(403);
  });

  it('shows an answer once its report is sent, and not while it is written or put right', async () => {
    const { id, round } = await t.submitted();
    await t.recorded(id, accepted(5_000));
    await answer(t.release(round.open.round.id));
    const report = await schedule(id, 'Synthetic report', fromToday(-1));
    await askQuestion(report.id);

    await answer(
      t.send(t.ann, 'PUT', mine(id, report.id, '/draft'), { answers: { f_track: 'no' } }, 'portal'),
    );
    expect(rowOf(await read(QUESTION), id)?.latestReport).toBeNull();

    const submit = (value: string) =>
      answer(
        t.send(
          t.ann,
          'POST',
          mine(id, report.id, '/submission'),
          { answers: { f_track: value } },
          'portal',
          null,
          randomUUID(),
        ),
      );
    await submit('yes');
    const sent = await read(QUESTION);
    expect(sent.questions).toContain(QUESTION);
    expect(rowOf(sent, id)).toMatchObject({
      checks: { reports_to_read: 1, reports_late: 0 },
      lateReport: null,
      latestReport: {
        title: 'Synthetic report',
        asked: true,
        answer: { kind: 'chosen', words: ['Synthetic yes'] },
      },
    });
    expect(rowOf(await read(), id)?.latestReport?.answer).toBeNull();
    expect(rowOf(await read('Synthetic: never asked'), id)?.latestReport?.answer).toBeNull();

    await answer(
      post(id, `/progress-reports/${report.id}/return`, { reason: 'Say more.', sections: [] }),
    );
    // It has been sent once, but it is with the grantee again and its day has gone by.
    const back = rowOf(await read(QUESTION), id);
    expect(back).toMatchObject({
      checks: { reports_to_read: 0, reports_late: 1 },
      lateReport: { title: 'Synthetic report', dueOn: fromToday(-1) },
      sentBack: { title: 'Synthetic report' },
      latestReport: null,
    });
    expect(back?.lateReport?.sentBackAt).toBe(back?.sentBack?.at);
  });
});
