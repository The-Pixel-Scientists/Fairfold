// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  addMonths,
  applicationSignals,
  checkStatus,
  latestIncome,
  raisedKinds,
  reportsSignal,
} from './signals.ts';

const rules = {
  countryFlagAt: 60,
  countryAction: 'Extra controls',
  countries: [
    { countryCode: 'NG', score: 72 },
    { countryCode: 'GB', score: 8 },
  ],
  sizePercent: 50,
  sizeAction: 'Legal review',
  reportsShown: true,
};
const facts = {
  applicationId: 'a',
  organisationId: 'o',
  roundName: 'Round',
  countries: ['GB', 'FR'],
  asked: { minor: 40_000, currency: 'GBP' },
};
const income = {
  incomeMinor: 100_000,
  currency: 'GBP',
  yearEnd: '2026-03-31',
  source: 'registry' as const,
  recordedAt: '2026-05-01T00:00:00.000Z',
};

describe('the signals', () => {
  it('raise nothing under the thresholds, and list unscored countries last', () => {
    const signals = applicationSignals(rules, facts, income);
    expect(raisedKinds(signals)).toEqual([]);
    expect(signals[0]).toMatchObject({
      countries: [
        { countryCode: 'GB', score: 8 },
        { countryCode: 'FR', score: null },
      ],
    });
    expect(signals[1]).toMatchObject({ percent: 40 });
  });

  it('raise a high-risk country and an ask over the share of income', () => {
    const signals = applicationSignals(
      rules,
      { ...facts, countries: ['NG'], asked: { minor: 60_000, currency: 'GBP' } },
      income,
    );
    expect(raisedKinds(signals)).toEqual(['country', 'size']);
  });

  it('compare nothing across currencies, and flag any ask against no income', () => {
    expect(applicationSignals(rules, facts, { ...income, currency: 'EUR' })[1]).toMatchObject({
      raised: false,
      percent: null,
    });
    expect(applicationSignals(rules, facts, { ...income, incomeMinor: 0 })[1]).toMatchObject({
      raised: true,
    });
  });

  it('leave a switched-off signal out', () => {
    expect(
      applicationSignals({ ...rules, countryFlagAt: null, sizePercent: null }, facts, income),
    ).toEqual([]);
    expect(reportsSignal({ ...rules, reportsShown: false }, [])).toEqual([]);
  });

  it("count only earlier reports, not the application's own", () => {
    const overdue = [
      { applicationId: 'a', title: 'Own', dueOn: '2026-01-01' },
      { applicationId: 'b', title: 'Earlier', dueOn: '2025-01-01' },
    ];
    expect(reportsSignal(rules, overdue, 'a')).toEqual([
      { kind: 'reports', raised: true, overdue: [overdue[1]] },
    ]);
  });
});

describe('the income compared', () => {
  it('is the latest year, preferring one entered on a tie', () => {
    const entered = { ...income, source: 'annual_accounts' as const };
    expect(latestIncome([income, entered])).toBe(entered);
    expect(latestIncome([{ ...income, yearEnd: '2027-03-31' }, entered])?.yearEnd).toBe(
      '2027-03-31',
    );
    expect(latestIncome([])).toBeNull();
  });
});

describe('when a check runs out', () => {
  it('adds months, keeping to the end of a shorter month', () => {
    expect(addMonths('2026-01-31T10:00:00.000Z', 1)).toBe('2026-02-28');
    expect(addMonths('2026-03-15T10:00:00.000Z', 12)).toBe('2027-03-15');
  });

  it('reads in progress, complete, running out soon or run out', () => {
    const set = { checkValidMonths: 12, checkWarningDays: 30 };
    expect(checkStatus(null, set, '2026-12-15').status).toBe('in_progress');
    expect(
      checkStatus('2026-01-01T00:00:00.000Z', { ...set, checkValidMonths: null }, '2030-01-01'),
    ).toEqual({ status: 'complete', expiresOn: null });
    expect(checkStatus('2026-06-01T00:00:00.000Z', set, '2026-12-15').status).toBe('complete');
    expect(checkStatus('2026-01-01T00:00:00.000Z', set, '2026-12-15')).toEqual({
      status: 'expiring',
      expiresOn: '2027-01-01',
    });
    expect(checkStatus('2025-12-01T00:00:00.000Z', set, '2026-12-15').status).toBe('expired');
  });
});
