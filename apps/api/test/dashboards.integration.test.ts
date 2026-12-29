// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Round and programme dashboards (#178), through the whole API against the
// test database, as app_api: a new round with two sent applications, one of
// them awarded and part paid, reads back in figures, stages, days and years,
// and neither dashboard reaches another funder.

import type { DecisionTimes } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted } from './decisions-api.ts';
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

    const other = await t.send(t.managerB, 'GET', `/console/rounds/${roundId}/dashboard`);
    expect(other.statusCode).toBe(404);
    const otherProgramme = await t.send(
      t.managerB,
      'GET',
      `/console/programmes/${dashboard.round.programme.id}/dashboard`,
    );
    expect(otherProgramme.statusCode).toBe(404);
  });
});
