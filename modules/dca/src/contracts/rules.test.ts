// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  budgetInputSchema,
  byCategory,
  contractProblems,
  contractState,
  financialYearOf,
  noticeBy,
  projectFigures,
  projectMonths,
  purchaseProblems,
  purchaseState,
  reportFigures,
  ruleFor,
  shippedDcaSettings,
  sumFigures,
  teamInputSchema,
  yearBefore,
  type ReportAmount,
} from './index.ts';

const TODAY = '2026-06-15';

describe('buying', () => {
  const quote = (id: string, amountMinor: number, validUntil: string | null = null) => ({
    id,
    amountMinor,
    validUntil,
  });

  it('goes by the last rule whose amount it reaches', () => {
    const rules = shippedDcaSettings.buyingRules;
    expect(ruleFor(rules, 99_999)).toMatchObject({ quotes: 1, approval: false });
    expect(ruleFor(rules, 100_000)).toMatchObject({ quotes: 2, approval: true });
    expect(ruleFor(rules, 90_000_000)).toMatchObject({ fromMinor: 5_000_000 });
    expect(ruleFor([], 100_000)).toMatchObject({ quotes: 0, approval: false });
  });

  it('says what an approver should know, and nothing where there is nothing', () => {
    const cheap = quote('a', 80_000);
    const dear = quote('b', 120_000, '2026-06-14');
    const find = (chosen: typeof cheap, quotes: number) =>
      purchaseProblems([cheap, dear], chosen, { quotes, approval: false }, 100_000, TODAY);
    expect(find(cheap, 2)).toEqual([]);
    expect(find(dear, 3)).toEqual(['few_quotes', 'not_cheapest', 'expired', 'over_estimate']);
    // The last day a quote holds still counts.
    expect(
      purchaseProblems([], quote('c', 1, TODAY), { quotes: 0, approval: false }, 1, TODAY),
    ).toEqual([]);
  });

  it('says when the supplier passes a limit with what else it has had (#1109)', () => {
    const only = quote('a', 99_999);
    const find = (total: { quotes: number; approval: boolean }, approval = false) =>
      purchaseProblems([only], only, { quotes: 1, approval }, 99_999, TODAY, total);
    expect(find({ quotes: 1, approval: false })).toEqual([]);
    expect(find({ quotes: 3, approval: false })).toEqual(['supplier_total']);
    expect(find({ quotes: 1, approval: true })).toEqual(['supplier_total']);
    expect(find({ quotes: 1, approval: true }, true)).toEqual([]);
  });

  it('needs at least one quote before a supplier can be chosen, whatever the rule', () => {
    const facts = { cancelled: false, contracted: false, approval: null, quotes: 0, wanted: 0 };
    expect(purchaseState(facts)).toBe('quoting');
    expect(purchaseState({ ...facts, quotes: 1 })).toBe('ready');
    expect(purchaseState({ ...facts, approval: 'requested' })).toBe('waiting');
    expect(purchaseState({ ...facts, approval: 'applied', contracted: true })).toBe('contracted');
    expect(purchaseState({ ...facts, approval: 'applied', cancelled: true })).toBe('cancelled');
  });
});

describe('a contract', () => {
  const facts = {
    valueMinor: 100,
    supplierId: 'a',
    needsApproval: true,
    approved: { supplierId: 'a', amountMinor: 100 },
    leftAfterMinor: 0,
  };

  it('is checked against what was approved and what the budget has left', () => {
    expect(contractProblems(facts)).toEqual([]);
    expect(contractProblems({ ...facts, approved: null })).toEqual(['not_approved']);
    expect(contractProblems({ ...facts, approved: null, needsApproval: false })).toEqual([]);
    expect(
      contractProblems({ ...facts, valueMinor: 101, supplierId: 'b', leftAfterMinor: -1 }),
    ).toEqual(['over_approved', 'other_supplier', 'over_budget']);
    expect(contractProblems({ ...facts, leftAfterMinor: null })).toEqual([]);
    const split = { ...facts, needsApproval: false, needsApprovalInTotal: true };
    expect(contractProblems({ ...split, approved: null })).toEqual(['supplier_total']);
    expect(contractProblems(split)).toEqual([]);
  });

  const contract = {
    startsOn: '2026-01-01',
    endsOn: '2026-12-31' as string | null,
    noticeDays: 90 as number | null,
    renews: false,
    endedOn: null as string | null,
  };

  it('nears its end by the last day to give notice, not its last day', () => {
    expect(noticeBy(contract)).toBe('2026-10-02');
    expect(noticeBy({ ...contract, noticeDays: null })).toBeNull();
    expect(contractState(contract, '2026-09-01', 30)).toBe('running');
    expect(contractState(contract, '2026-09-02', 30)).toBe('ending');
    expect(contractState({ ...contract, noticeDays: null }, '2026-09-02', 30)).toBe('running');
  });

  it('is past its last day until someone ends it, unless it renews', () => {
    expect(contractState(contract, '2027-01-01', 30)).toBe('over');
    expect(contractState({ ...contract, renews: true }, '2027-01-01', 30)).toBe('running');
    expect(contractState({ ...contract, endedOn: '2027-01-02' }, '2027-02-01', 30)).toBe('ended');
    expect(contractState({ ...contract, startsOn: '2026-07-01' }, TODAY, 30)).toBe('coming');
    expect(contractState({ ...contract, endsOn: null }, '2036-01-01', 30)).toBe('running');
  });
});

describe("a project's figures", () => {
  const flows = [
    { category: 'staff', amountMinor: 70, state: 'spent', on: '2026-11-03' },
    { category: 'travel', amountMinor: 20, state: 'promised', on: '2027-01-09' },
    { category: 'old', amountMinor: 5, state: 'promised', on: null },
  ] as const;

  it('leave what is neither spent nor agreed, and nothing to compare with no budget', () => {
    expect(projectFigures([{ category: 'staff', amountMinor: 80 }], flows)).toEqual({
      budgetMinor: 80,
      spentMinor: 70,
      promisedMinor: 25,
      leftMinor: -15,
    });
    expect(projectFigures([], flows)).toMatchObject({ budgetMinor: null, leftMinor: null });
  });

  it('come by category in the order of the list, with one it no longer has last', () => {
    const rows = byCategory([{ category: 'events', amountMinor: 9 }], flows, [
      'events',
      'travel',
      'unused',
      'staff',
    ]);
    expect(rows.map((row) => row.category)).toEqual(['events', 'travel', 'staff', 'old']);
  });

  it('leave no month out between the first and the last', () => {
    expect(projectMonths(flows)).toEqual([
      { month: '2026-11', spentMinor: 70, promisedMinor: 0 },
      { month: '2026-12', spentMinor: 0, promisedMinor: 0 },
      { month: '2027-01', spentMinor: 0, promisedMinor: 20 },
    ]);
    expect(projectMonths([])).toEqual([]);
  });
});

describe('the report on charitable activities', () => {
  const amounts: ReportAmount[] = [
    { activity: 'online', part: 'direct', amountMinor: 300 },
    { activity: 'online', part: 'support', amountMinor: 50 },
    { activity: 'skills', part: 'institutions', amountMinor: 100 },
    { activity: 'skills', part: 'individuals', amountMinor: 200 },
    { activity: null, part: 'direct', amountMinor: 100 },
  ];
  const supportOf = (basis: 'all' | 'direct' | 'grants' | 'even', amountMinor: number) => {
    const { activities } = reportFigures(amounts, [{ amountMinor, basis }]);
    return ['online', 'skills', null].map((key) => activities.get(key)?.supportMinor);
  };

  it('shares a cost by its basis, to the penny', () => {
    // Its own support cost is not part of what an activity is weighed by.
    expect(supportOf('all', 700)).toEqual([350, 300, 100]);
    expect(supportOf('direct', 400)).toEqual([350, 0, 100]);
    expect(supportOf('grants', 400)).toEqual([50, 400, 0]);
    const even = supportOf('even', 100);
    expect(even.reduce<number>((sum, part) => sum + (part ?? 0), 0)).toBe(150);
  });

  it('comes to the same whatever order the shared costs are in', () => {
    const shared = [
      { amountMinor: 999, basis: 'all' },
      { amountMinor: 101, basis: 'direct' },
    ] as const;
    expect(reportFigures(amounts, shared)).toEqual(reportFigures(amounts, shared.toReversed()));
    const total = sumFigures([...reportFigures(amounts, shared).activities.values()]);
    expect(total).toMatchObject({ supportMinor: 1150, totalMinor: 700 + 1150 });
  });

  it('says what no activity could take a share of', () => {
    expect(reportFigures([], [{ amountMinor: 40, basis: 'even' }])).toEqual({
      activities: new Map(),
      unsharedMinor: 40,
    });
  });

  it('runs from the first of the month the financial year starts in', () => {
    expect(financialYearOf('2026-03-31', 4)).toEqual({
      startsOn: '2025-04-01',
      endsOn: '2026-03-31',
    });
    expect(financialYearOf('2026-04-01', 4).startsOn).toBe('2026-04-01');
    // One that starts in March ends on the last of February, leap year or not.
    expect(financialYearOf('2027-05-01', 3).endsOn).toBe('2028-02-29');
    expect(yearBefore(financialYearOf('2026-06-01', 1)).startsOn).toBe('2025-01-01');
  });
});

describe('what a form sends', () => {
  it('says which budget line is wrong, and why', () => {
    const { error } = budgetInputSchema.safeParse({
      lines: [
        { categoryKey: 'staff', description: '', amountMinor: 100 },
        { categoryKey: '', description: '', amountMinor: 0 },
      ],
    });
    expect(error?.issues.map((issue) => issue.path.join('.'))).toEqual([
      'lines.1.categoryKey',
      'lines.1.amountMinor',
    ]);
  });

  it('takes no last day before the first', () => {
    const input = {
      membershipId: '00000000-0000-4000-8000-000000000001',
      roleKey: 'delivery',
      fromOn: '2026-05-02',
    };
    expect(teamInputSchema.safeParse({ ...input, toOn: '2026-05-02' }).success).toBe(true);
    expect(teamInputSchema.safeParse({ ...input, toOn: null }).success).toBe(true);
    const { error } = teamInputSchema.safeParse({ ...input, toOn: '2026-05-01' });
    expect(error?.issues[0]?.path).toEqual(['toOn']);
  });
});
