// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { shippedRules, type ScorecardMeasure } from '../../contracts/index.ts';
import type { RatedGrant } from './read.ts';
import { countRatings, monthEndsBefore, monthsBefore, ratedOn, rowOf } from './scorecard.ts';

const TODAY = '2026-12-15';

let made = 0;
const grant = (change: Partial<RatedGrant> = {}): RatedGrant => ({
  id: `grant-${String(++made)}`,
  programmeId: 'programme',
  liveOn: '2025-01-01',
  closedOn: null,
  endsOn: null,
  reports: [],
  payments: [],
  conditions: [],
  plan: [],
  spending: [],
  risks: [],
  byHand: [],
  ...change,
});

const report = (dueOn: string, sentOn: string | null) => ({
  title: 'Report',
  dueOn,
  sentOn,
  returnedOn: null,
});

const payment = (dueOn: string, paidOn: string | null, id = 'p') => ({
  id,
  dueOn,
  sentOn: null,
  paidOn,
});

const row = (grants: readonly RatedGrant[], rate = 1) =>
  rowOf(
    { id: null, title: 'Every programme' },
    grants,
    (day) => ratedOn(grants, shippedRules, day),
    shippedRules,
    TODAY,
    (_, minor) => (rate === 0 ? null : minor * rate),
    { awardedMinor: 0, paidMinor: 0 },
  );

const measured = (grants: readonly RatedGrant[], key: ScorecardMeasure) => {
  const found = row(grants).measures.find(({ measure }) => measure === key);
  return [found?.rating, found?.value, found?.words, found?.before?.value];
};

describe('the days a scorecard asks about', () => {
  it('goes back whole months, to the last day of a shorter one', () => {
    expect(monthsBefore('2026-12-31', 3)).toBe('2026-09-30');
    expect(monthsBefore('2026-03-31', 1)).toBe('2026-02-28');
    expect(monthsBefore('2028-02-29', 12)).toBe('2027-02-28');
    expect(monthsBefore('2026-12-31', -2)).toBe('2027-02-28');
    expect(monthEndsBefore('2026-03-31', 3)).toEqual(['2025-12-31', '2026-01-31', '2026-02-28']);
  });
});

describe('the measures of a programme', () => {
  it('counts a report as on time until the day its check turns amber', () => {
    const grants = [
      grant({
        reports: [
          report('2026-11-01', '2026-11-01'),
          report('2026-10-01', '2026-10-02'),
          report('2026-12-14', null),
          // Not due yet, and due more than a year ago.
          report('2027-01-01', null),
          report('2025-06-01', '2025-05-20'),
        ],
      }),
      // Due after the grant had closed, so nobody chases it.
      grant({ closedOn: '2026-06-01', reports: [report('2026-07-01', null)] }),
    ];
    expect(measured(grants, 'reports_on_time')).toEqual(['red', 33, '1 of 3 reports', 100]);
  });

  it('leaves a payment out while a condition holds it, and counts from when it was settled', () => {
    const held = { paymentId: 'p', decidedOn: null };
    const settled = { paymentId: 'p', decidedOn: '2026-11-01' };
    const late = payment('2026-09-01', null);
    expect(measured([grant({ payments: [late], conditions: [held] })], 'payments_on_time')).toEqual(
      [null, null, 'No payment was due in the last 12 months', undefined],
    );
    const paid = payment('2026-09-01', '2026-11-05');
    expect(
      measured([grant({ payments: [paid], conditions: [settled] })], 'payments_on_time'),
    ).toEqual(['green', 100, '1 of 1 payment', undefined]);
    expect(measured([grant({ payments: [paid] })], 'payments_on_time')[1]).toBe(0);
    // Within the week before the check turns amber, it is neither yet.
    const waiting = payment('2026-12-10', null);
    expect(measured([grant({ payments: [waiting] })], 'payments_on_time')[1]).toBeNull();
  });

  it('adds up spending in one currency, and leaves out what has no rate', () => {
    const spending = grant({
      plan: [{ year: 2026, quarter: 3, committedMinor: 100_00 }],
      spending: [{ upTo: '2026-09-30', reportedOn: '2026-10-05', minor: 80_00 }],
    });
    expect(measured([spending], 'spending')).toEqual([
      'amber',
      20,
      'Spending is 20% under plan, across 1 grant',
      undefined,
    ]);
    expect(row([spending], 0).measures.find(({ measure }) => measure === 'spending')?.value).toBe(
      null,
    );
  });

  it('compares today with three months ago, by the same rules', () => {
    const turned = grant({ reports: [report('2026-11-01', null)] });
    const fine = grant({ reports: [report('2026-08-01', '2026-08-01')] });
    expect(measured([turned, fine], 'on_track')).toEqual(['red', 50, '1 of 2 grants', 100]);
  });

  it('counts by rating and by check, and a rating by hand only until its last day', () => {
    const byHand = {
      rating: 'red' as const,
      reason: 'Synthetic reason.',
      from: '2026-12-01',
      until: TODAY,
      endedOn: null,
      endedAt: null,
      by: null,
      at: '2026-12-01T09:00:00.000Z',
    };
    const fine = { reports: [report('2026-08-01', '2026-08-01')] };
    const found = row([
      grant({ ...fine, byHand: [byHand] }),
      grant({ ...fine, byHand: [{ ...byHand, until: '2026-12-14' }] }),
      grant({ ...fine, byHand: [{ ...byHand, endedOn: TODAY }] }),
      grant({ reports: [report('2026-12-10', null)] }),
      grant(),
      grant({ closedOn: '2026-12-01', reports: [report('2026-10-01', null)] }),
    ]);
    expect(found.live).toBe(5);
    expect(found.counts).toEqual({ red: 1, amber: 1, green: 2, none: 1 });
    expect(found.checks.find(({ check }) => check === 'reports')).toEqual({
      check: 'reports',
      checked: 4,
      amber: 1,
      red: 0,
    });
    expect(countRatings([null])).toEqual({ red: 0, amber: 0, green: 0, none: 0 });
  });
});
