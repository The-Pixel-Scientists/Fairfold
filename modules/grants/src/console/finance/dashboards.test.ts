// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { ProgrammeDashboard, RoundDashboard } from '../../contracts/index.ts';
import {
  bandRows,
  daysWords,
  decisionTakeaway,
  budgetsBeside,
  funnelOf,
  lastDaysShare,
  narrowestStep,
  percent,
  roundRows,
} from './dashboards.ts';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}`;

const dashboard: RoundDashboard = {
  round: {
    id: id(1),
    title: 'Spring',
    programme: { id: id(2), title: 'Community' },
    opensAt: '2027-02-01T09:00:00.000Z',
    closesAt: '2027-02-05T17:00:00.000Z',
    timezone: 'Europe/London',
    budgetMinor: 10_000_000,
  },
  currency: 'GBP',
  figures: {
    started: 40,
    submitted: 30,
    withdrawn: 1,
    eligible: 24,
    decided: 20,
    awarded: 6,
    askedMinor: 30_000_000,
    asking: 28,
    awardedMinor: 9_000_000,
  },
  decisionTimes: {
    decided: 20,
    medianDays: 42,
    mostDays: 70,
    longestDays: 95,
    told: 9,
    toldMedianDays: 49,
    waiting: 9,
    longestWaitDays: 60,
    bands: [
      { weeks: 4, decided: 3 },
      { weeks: 8, decided: 12 },
      { weeks: 12, decided: 4 },
      { weeks: 16, decided: 1 },
      { weeks: 26, decided: 0 },
      { weeks: null, decided: 0 },
    ],
  },
  stages: [
    { id: id(3), name: 'Intake', reached: 24 },
    { id: id(4), name: 'Panel', reached: 12 },
  ],
  days: [
    { day: '2027-02-01', sent: 2 },
    { day: '2027-02-02', sent: 3 },
    { day: '2027-02-03', sent: 5 },
    { day: '2027-02-04', sent: 8 },
    { day: '2027-02-05', sent: 12 },
  ],
  countries: [],
};

describe('the round dashboard in words', () => {
  it('leaves out eligibility where no form asks about it, and says what the budgets come to (#1119)', () => {
    const { figures } = dashboard;
    const none = { ...dashboard, figures: { ...figures, asksEligibility: false } };
    expect(funnelOf(none).map(({ key }) => key)).not.toContain('eligible');
    const beside = (change: object) =>
      budgetsBeside({ ...dashboard, figures: { ...figures, ...change } });
    expect(beside({})).toBe('');
    expect(beside({ budgets: 28, budgetsMinor: figures.askedMinor, budgetsDiffer: 0 })).toBe('');
    expect(beside({ budgets: 4, budgetsMinor: 1_300_000, budgetsDiffer: 1 })).toBe(
      '. 4 budgets come to £13,000, and 1 differs from the amount asked for',
    );
    expect(beside({ budgets: 1, budgetsMinor: 1_300_000, budgetsDiffer: 0 })).toBe(
      '. 1 budget comes to £13,000',
    );
  });

  it('runs the funnel from started through each stage to awarded', () => {
    expect(funnelOf(dashboard).map((step) => [step.label, step.count])).toEqual([
      ['Started', 40],
      ['Sent', 30],
      ['Eligible', 24],
      ['Intake', 24],
      ['Panel', 12],
      ['Awarded', 6],
    ]);
  });

  it('names the narrowest step after sending, or says nothing was sent', () => {
    expect(narrowestStep(funnelOf(dashboard))).toBe(
      '50% went from intake to panel, the narrowest step.',
    );
    const none = {
      ...dashboard,
      figures: { ...dashboard.figures, submitted: 0, eligible: 0, awarded: 0 },
      stages: [],
    };
    expect(narrowestStep(funnelOf(none))).toBe('No applications have been sent yet.');
  });

  it('counts what came in the last days before closing', () => {
    expect(lastDaysShare(dashboard.days, '2027-02-05')).toEqual({
      from: 2,
      end: 4,
      total: 30,
      inLast: 25,
    });
    expect(percent(25, 30)).toBe('83%');
    expect(percent(1, 0)).toBe('–');
  });

  it('compares rounds by award rate and how far asks ran over the budget', () => {
    const programme: ProgrammeDashboard = {
      programme: { id: id(2), title: 'Community' },
      currency: 'GBP',
      missingRates: [],
      rounds: [
        {
          id: id(1),
          title: 'Spring',
          opensAt: dashboard.round.opensAt,
          closesAt: dashboard.round.closesAt,
          budgetMinor: 10_000_000,
          submitted: 30,
          awarded: 6,
          askedMinor: 30_000_000,
          awardedMinor: 9_000_000,
          medianDays: 42,
        },
      ],
      decisionTimes: dashboard.decisionTimes,
      years: [],
    };
    expect(roundRows(programme)[0]).toMatchObject({
      awardRate: '20%',
      oversubscribed: '3.0 times',
    });
  });

  it('says how long decisions take, in bands up to the longest', () => {
    const times = dashboard.decisionTimes;
    expect(daysWords(1)).toBe('1 day');
    expect(daysWords(null)).toBe('–');
    expect(bandRows(times).map(({ label }) => label)).toEqual([
      'Up to 4 weeks',
      '4 to 8 weeks',
      '8 to 12 weeks',
      '12 to 16 weeks',
    ]);
    expect(decisionTakeaway(times)).toBe(
      'Half the applications were decided within 42 days of being sent. One still waiting has waited 60 days.',
    );
    expect(decisionTakeaway({ ...times, longestWaitDays: 10 })).toBe(
      'Half the applications were decided within 42 days of being sent.',
    );
    expect(decisionTakeaway({ ...times, decided: 0, medianDays: null })).toBe(
      'Nothing is decided yet. The longest wait so far is 60 days.',
    );
  });
});
