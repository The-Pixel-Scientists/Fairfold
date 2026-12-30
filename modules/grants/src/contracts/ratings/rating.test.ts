// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { planWithin } from '../award/spend.ts';
import {
  checksOn,
  liveOn,
  plannedBy,
  rateHigh,
  rateLow,
  reasonsFor,
  shippedRatingRules,
  workedOut,
  type RatingCheck,
  type RatingFacts,
} from './rating.ts';

const TODAY = '2026-12-01';

const grant = (change: Partial<RatingFacts> = {}): RatingFacts => ({
  liveOn: '2026-01-01',
  closedOn: null,
  startsOn: '2026-01-01',
  endsOn: null,
  reports: [],
  payments: [],
  conditions: [],
  plan: [],
  spending: [],
  risks: [],
  ...change,
});

const report = (dueOn: string, sentOn: string | null = null, returnedOn: string | null = null) => ({
  title: 'Progress report',
  dueOn,
  sentOn,
  returnedOn,
});

const found = (facts: Partial<RatingFacts>, check: RatingCheck, day = TODAY) => {
  const result = checksOn(grant(facts), shippedRatingRules, day).find((one) => one.check === check);
  return [result?.rating, result?.words];
};

describe('the checks on a grant', () => {
  it.each([
    ['nothing to look at', {}, [null, 'No reports are asked for']],
    ['one due today', { reports: [report(TODAY)] }, ['green', 'No report is late']],
    ['one a day late', { reports: [report('2026-11-30')] }, ['amber', '1 report is 1 day late']],
    [
      'two late, the worst by 28 days',
      { reports: [report('2026-11-03'), report('2026-11-20'), report('2027-03-01')] },
      ['red', '2 reports are late, one by 28 days'],
    ],
    [
      'one sent late',
      { reports: [report('2026-10-01', '2026-11-01')] },
      ['green', 'No report is late'],
    ],
    [
      'one sent back and not sent again',
      { reports: [report('2026-11-20', '2026-11-19', '2026-11-25')] },
      ['amber', '1 report is 11 days late'],
    ],
  ])('reads reports: %s', (_, facts, expected) => {
    expect(found(facts, 'reports')).toEqual(expected);
  });

  it('calls a payment the bank sent back late from the day it came back, until it is on its way again', () => {
    const back = {
      id: 'a',
      dueOn: '2026-11-21',
      sentOn: '2026-11-20',
      paidOn: null,
      returnedOn: '2026-11-28',
    };
    expect(found({ payments: [back] }, 'payments')).toEqual(['amber', '1 payment is 10 days late']);
    for (const payment of [
      { ...back, returnedOn: '2026-12-02' },
      { ...back, returnedOn: null },
    ]) {
      expect(found({ payments: [payment] }, 'payments')).toEqual(['green', 'No payment is late']);
    }
  });

  it('puts a late payment that a condition holds down to the condition', () => {
    const payments = [
      { id: 'a', dueOn: '2026-11-21', sentOn: null, paidOn: null },
      { id: 'b', dueOn: '2026-10-01', sentOn: null, paidOn: '2026-10-01' },
      { id: 'c', dueOn: '2026-08-01', sentOn: '2026-07-30', paidOn: null },
    ];
    expect(found({ payments }, 'payments')).toEqual(['amber', '1 payment is 10 days late']);
    const held = { payments, conditions: [{ paymentId: 'a', decidedOn: null }] };
    expect(found(held, 'payments')).toEqual(['green', 'No payment is late']);
    expect(found(held, 'conditions')).toEqual([
      'amber',
      'A condition has held up a payment for 10 days',
    ]);
    const settled = { payments, conditions: [{ paymentId: 'a', decidedOn: '2026-11-25' }] };
    expect(found(settled, 'payments')[0]).toBe('amber');
    expect(found(settled, 'conditions')).toEqual(['green', 'Every condition is settled']);
    const early = { payments: [], conditions: [{ paymentId: null, decidedOn: null }] };
    expect(found(early, 'conditions')).toEqual([
      'green',
      '1 condition is open, holding up nothing yet',
    ]);
  });

  it('reads the end date', () => {
    expect(found({ endsOn: '2026-12-31' }, 'end_date')).toEqual(['green', 'It ends in 30 days']);
    expect(found({ endsOn: TODAY }, 'end_date')).toEqual(['green', 'It ends today']);
    expect(found({ endsOn: '2026-11-01' }, 'end_date')).toEqual([
      'amber',
      'It ended 30 days ago and is not closed',
    ]);
  });

  it('compares spending with the plan on the day it runs to, not on today', () => {
    const plan = [
      { year: 2026, quarter: 1, committedMinor: 100_00 },
      { year: 2026, quarter: 2, committedMinor: 100_00 },
      { year: 2026, quarter: 3, committedMinor: 100_00 },
    ];
    const spent = (minor: number) => ({
      plan,
      spending: [{ upTo: '2026-06-30', reportedOn: '2026-07-10', minor }],
    });
    expect(found(spent(200_00), 'spending')).toEqual(['green', 'Spending is on plan']);
    expect(found(spent(160_00), 'spending')).toEqual(['amber', 'Spending is 20% under plan']);
    expect(found(spent(270_00), 'spending')).toEqual(['red', 'Spending is 35% over plan']);
    expect(found(spent(270_00), 'spending', '2026-07-09')[0]).toBeNull();
  });

  it('reads where each open risk stood that day', () => {
    const review = (on: string, score: number, open = true, riskId = 'a') => ({
      on,
      riskId,
      score,
      open,
    });
    const risks = [
      review('2026-02-01', 16),
      review('2026-06-01', 8),
      review('2026-11-01', 8, false),
    ];
    expect(found({ risks }, 'risks', '2026-01-31')[0]).toBeNull();
    expect(found({ risks }, 'risks', '2026-03-01')).toEqual([
      'red',
      '1 risk is open, scored 16 of 25 (severe)',
    ]);
    expect(found({ risks }, 'risks', '2026-07-01')[0]).toBe('green');
    expect(found({ risks }, 'risks')).toEqual(['green', 'No risk is open']);
  });

  it('leaves out a check that is off', () => {
    const rules = { ...shippedRatingRules, reports: { on: false, amber: 1, red: 28 } };
    const checks = checksOn(grant({ reports: [report('2026-01-01')] }), rules, TODAY);
    expect(checks.map(({ check }) => check)).not.toContain('reports');
    expect(workedOut(checks)).toBeNull();
  });
});

describe('a rating', () => {
  it('is as red as the reddest check, with every check as red as it for a reason', () => {
    const checks = checksOn(
      grant({
        reports: [report('2026-10-01')],
        payments: [{ id: 'a', dueOn: '2026-11-20', sentOn: null, paidOn: null }],
        endsOn: '2026-08-01',
      }),
      shippedRatingRules,
      TODAY,
    );
    expect(workedOut(checks)).toBe('red');
    expect(reasonsFor(checks).map(({ check }) => check)).toEqual(['reports', 'end_date']);
  });

  it('is never green for a grant with nothing to check', () => {
    const checks = checksOn(grant(), shippedRatingRules, TODAY);
    expect(workedOut(checks)).toBeNull();
    expect(reasonsFor(checks)).toEqual([]);
  });

  it('turns at the threshold itself', () => {
    const low = { amber: 10, red: 25 };
    expect([9, 10, 24, 25].map((value) => rateLow(value, low))).toEqual([
      'green',
      'amber',
      'amber',
      'red',
    ]);
    const high = { amber: 80, red: 60 };
    expect([80, 79, 60, 59].map((value) => rateHigh(value, high))).toEqual([
      'green',
      'amber',
      'amber',
      'red',
    ]);
  });
});

it('counts a grant as live from the day it went live to the day before it closed', () => {
  const facts = grant({ closedOn: '2026-06-01' });
  expect(
    ['2025-12-31', '2026-01-01', '2026-05-31', '2026-06-01'].map((day) => liveOn(facts, day)),
  ).toEqual([false, true, true, false]);
});

it('plans spending evenly between the ends of two periods', () => {
  const plan = [
    { date: '2026-01-01', value: 0 },
    { date: '2026-01-11', value: 100 },
  ];
  expect(['2025-12-01', '2026-01-06', '2026-02-01'].map((day) => plannedBy(plan, day))).toEqual([
    0, 50, 100,
  ]);
});

it('plans the budget over the days the work runs, however long its periods are', () => {
  const plan = [
    { date: '2026-01-01', value: 0 },
    { date: '2026-12-31', value: 9_100 },
  ];
  expect(planWithin(plan, '2025-11-01', null)).toEqual(plan);
  expect(planWithin(plan, '2025-11-01', '2027-03-31')).toEqual(plan);
  // 91 days are left of the year, and 30 of them have gone by.
  expect(plannedBy(planWithin(plan, '2026-10-01', null), '2026-10-31')).toBe(3_000);
  // It ends on 30 June, so half of its 180 days is half of the money.
  expect(plannedBy(planWithin(plan, '2026-01-01', '2026-06-30'), '2026-04-01')).toBe(4_550);
  // One that runs outside every period has only the whole plan to go by.
  expect(planWithin(plan, '2027-03-01', null)).toEqual(plan);
  expect(planWithin(plan, '2025-01-01', '2025-12-01')).toEqual(plan);

  const spent = (change: Partial<RatingFacts>, upTo: string, minor: number) =>
    checksOn(
      grant({
        plan: [{ year: 2026, quarter: null, committedMinor: 9_100 }],
        spending: [{ upTo, reportedOn: upTo, minor }],
        ...change,
      }),
      shippedRatingRules,
      '2026-12-30',
    ).find(({ check }) => check === 'spending');
  const onPlan = { check: 'spending', rating: 'green', words: 'Spending is on plan' };
  expect(spent({ startsOn: '2026-10-01' }, '2026-10-31', 3_000)).toEqual(onPlan);
  expect(spent({ endsOn: '2026-06-30' }, '2026-04-01', 4_550)).toEqual(onPlan);
});
