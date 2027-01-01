// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Round and programme dashboards (#178), through the whole API against the
// test database, as app_api: a new round with two sent applications, one of
// them awarded and part paid, reads back in figures, stages, days and years,
// and neither dashboard reaches another funder.

import type { DecisionTimes } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted } from './decisions-api.ts';
import { title } from './forms-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer } from './programme-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41437');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface RoundDashboard {
  round: { id: string; programme: { id: string }; budgetMinor: number };
  figures: {
    started: number;
    submitted: number;
    withdrawn: number;
    decided: number;
    awarded: number;
    awardedMinor: number;
    eligible: number;
    asksEligibility: boolean;
    askedMinor: number;
    asking: number;
    budgetsMinor: number;
    budgets: number;
    budgetsDiffer: number;
  };
  decisionTimes: DecisionTimes;
  stages: { name: string; reached: number }[];
  days: { day: string; sent: number }[];
  countries: { code: string; applications: number }[];
}

interface ProgrammeDashboard {
  rounds: { id: string; submitted: number; awarded: number; awardedMinor: number }[];
  decisionTimes: DecisionTimes;
  years: { year: number; name: string; awarded: number; awardedMinor: number; paidMinor: number }[];
}

describe('the dashboards', () => {
  it('count a round from first starts to awards, and its programme by year', async () => {
    const round = await t.reviewRound();
    const roundId = round.open.round.id;
    const first = await t.submission(round, t.ann);
    await t.submission(round, t.ann);
    await t.recorded(first, accepted(25_000));
    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${first}/payments`, {
        payments: [
          { dueOn: '2027-04-01', amountMinor: 1_500_000, basis: 'liability', paidOn: '2026-04-02' },
          { dueOn: '2027-10-01', amountMinor: 1_000_000, basis: 'liability', paidOn: null },
        ],
      }),
    );

    const dashboard = await answer<RoundDashboard>(
      t.send(t.managerA, 'GET', `/console/rounds/${roundId}/dashboard`),
    );
    expect(dashboard.figures).toMatchObject({
      started: 2,
      submitted: 2,
      withdrawn: 0,
      decided: 1,
      awarded: 1,
      awardedMinor: 2_500_000,
    });
    // One is decided the day it was sent, and nobody is told; the other waits.
    const times = {
      decided: 1,
      medianDays: 0,
      mostDays: null,
      longestDays: 0,
      told: 0,
      toldMedianDays: null,
      waiting: 1,
      longestWaitDays: 0,
    };
    expect(dashboard.decisionTimes).toMatchObject(times);
    // Both were moved to review, so both have reached every stage up to it and none past it.
    expect(dashboard.stages.map((stage) => stage.reached)).toEqual([2, 2, 0]);
    expect(dashboard.days.reduce((sum, day) => sum + day.sent, 0)).toBe(2);
    expect(dashboard.days.length).toBeGreaterThanOrEqual(10);

    const programme = await answer<ProgrammeDashboard>(
      t.send(t.managerA, 'GET', `/console/programmes/${dashboard.round.programme.id}/dashboard`),
    );
    expect(programme.rounds).toEqual([
      expect.objectContaining({ id: roundId, submitted: 2, awarded: 1, awardedMinor: 2_500_000 }),
    ]);
    expect(programme.decisionTimes).toMatchObject(times);
    expect(programme.rounds[0]).toMatchObject({ medianDays: 0 });
    // Paid on 2 April 2026: the financial year from April 2026 (#349).
    expect(programme.years.find((year) => year.year === 2026)).toMatchObject({
      name: '2026/27',
      paidMinor: 1_500_000,
    });
    expect(programme.years.reduce((sum, year) => sum + year.awarded, 0)).toBe(1);

    // Once the offer is withdrawn the round has that money back, here and in Decisions (#1207).
    await answer(
      t.send(t.managerA, 'POST', `/console/submissions/${first}/lifecycle/status`, {
        status: 'offer_withdrawn',
        effectiveOn: '2026-12-01',
      }),
    );
    const after = await answer<RoundDashboard>(
      t.send(t.managerA, 'GET', `/console/rounds/${roundId}/dashboard`),
    );
    expect(after.figures).toMatchObject({ decided: 1, awarded: 0, awardedMinor: 0 });
    const decisions = await answer<{
      awarded: { amountMinor: number };
      submissions: { submissionId: string; offerWithdrawn?: true }[];
    }>(t.send(t.managerA, 'GET', `/console/rounds/${roundId}/decisions`));
    expect(decisions.awarded.amountMinor).toBe(0);
    expect(
      decisions.submissions.map(({ submissionId, offerWithdrawn }) => [
        submissionId === first,
        offerWithdrawn,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [true, true],
        [false, undefined],
      ]),
    );

    const other = await t.send(t.managerB, 'GET', `/console/rounds/${roundId}/dashboard`);
    expect(other.statusCode).toBe(404);
    const otherProgramme = await t.send(
      t.managerB,
      'GET',
      `/console/programmes/${dashboard.round.programme.id}/dashboard`,
    );
    expect(otherProgramme.statusCode).toBe(404);
  });

  it('add up what applicants ask for, not their budgets, and leave out what is withdrawn (#1119)', async () => {
    const ask = { id: 'f_ask', type: 'currency', label: 'How much are you asking us for?' };
    const income = { id: 'f_income', type: 'currency', label: 'What was your income last year?' };
    const open = await t.openRound(t.managerA, [title, income, ask]);
    const send = async (pounds: number) => {
      const draft = await t.aDraft(t.ann, open.round.id);
      const saved = await t.saved(t.ann, draft, {
        f_title: 'Village hall roof',
        f_income: { amountMinor: 9_900_000, currency: 'GBP' },
        f_ask: { amountMinor: pounds * 100, currency: 'GBP' },
      });
      await answer(t.submit(t.ann, saved));
      return draft.id;
    };
    const first = await send(8_000);
    await send(5_000);
    const gone = await send(2_000);
    await answer(t.send(t.ann, 'POST', t.path(gone, '/withdraw')));
    const line = {
      category: 'Materials',
      year: 2027,
      quarter: null,
      plannedMinor: 1_400_055,
      contractedMinor: null,
      actualMinor: null,
    };
    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${first}/budget`, { lines: [line] }),
    );

    const { figures } = await answer<RoundDashboard>(
      t.send(t.managerA, 'GET', `/console/rounds/${open.round.id}/dashboard`),
    );
    expect(figures).toMatchObject({
      submitted: 3,
      eligible: 3,
      asksEligibility: false,
      askedMinor: 1_300_000,
      asking: 2,
      budgetsMinor: 1_400_055,
      budgets: 1,
      budgetsDiffer: 1,
    });
    const listed = await t.list(open.round.id);
    expect(listed.submissions.find(({ submissionId }) => submissionId === first)).toMatchObject({
      amountAsked: { amountMinor: 800_000 },
      budget: { amountMinor: 1_400_055 },
    });
  });
});
