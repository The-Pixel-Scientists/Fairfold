// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  byMonth,
  figuresOf,
  fundFlows,
  shareOut,
  stateOf,
  useProblems,
  type Flow,
  type FundFlow,
} from './position.ts';

const flow = (id: string, on: string, amountMinor: number, state: Flow['state'] = 'promised') => ({
  id,
  on,
  amountMinor,
  state,
});

const totalOf = (flows: readonly FundFlow[], fundId: string | null) =>
  flows.filter((part) => part.fundId === fundId).reduce((sum, part) => sum + part.amountMinor, 0);

describe('sharing an amount between funds', () => {
  it('keeps to the proportions, and leaves the part no fund covers with no fund', () => {
    expect(
      shareOut(
        100,
        [
          { fundId: 'a', amountMinor: 500 },
          { fundId: 'b', amountMinor: 300 },
        ],
        1000,
      ),
    ).toEqual([
      { fundId: 'a', amountMinor: 50 },
      { fundId: 'b', amountMinor: 30 },
      { fundId: null, amountMinor: 20 },
    ]);
  });

  it('draws on no fund when none is chosen', () => {
    expect(shareOut(100, [], 1000)).toEqual([{ fundId: null, amountMinor: 100 }]);
  });
});

describe('the payments of an award', () => {
  const shares = [
    { fundId: 'a', amountMinor: 1_000_001 },
    { fundId: 'b', amountMinor: 499_999 },
  ];

  it('add up for each fund to exactly what it was given, whatever the instalments', () => {
    const cases = [
      [500_000, 500_000, 500_000],
      [1, 1, 1, 1_499_997],
      [333_333, 333_333, 833_334],
      Array.from({ length: 1500 }, () => 1000),
    ];
    for (const amounts of cases) {
      const use = {
        amountMinor: 1_500_000,
        undatedMinor: 0,
        flows: amounts.map((amount, index) =>
          flow(String(index).padStart(4, '0'), '2027-05-01', amount),
        ),
      };
      const flows = fundFlows(use, shares, new Map());
      expect(totalOf(flows, 'a')).toBe(1_000_001);
      expect(totalOf(flows, 'b')).toBe(499_999);
      expect(flows.every((part) => part.amountMinor > 0)).toBe(true);
      for (const [index, amount] of amounts.entries()) {
        const parts = flows.filter((part) => part.flowId === String(index).padStart(4, '0'));
        expect(parts.reduce((sum, part) => sum + part.amountMinor, 0)).toBe(amount);
      }
    }
  });

  it("leave out the money with no date, and use a payment's own funds before its award's", () => {
    const use = {
      amountMinor: 1_500_000,
      undatedMinor: 500_000,
      flows: [flow('one', '2027-05-01', 500_000, 'spent'), flow('two', '2027-11-01', 500_000)],
    };
    const flows = fundFlows(
      use,
      shares,
      new Map([['two', [{ fundId: 'b', amountMinor: 500_000 }]]]),
    );
    expect(flows.filter((part) => part.flowId === 'two')).toEqual([
      { fundId: 'b', flowId: 'two', on: '2027-11-01', amountMinor: 500_000, state: 'promised' },
    ]);
    expect(flows.filter((part) => part.on === null).map((part) => part.state)).toEqual([
      'promised',
      'promised',
    ]);
  });

  it('stay in the fund that paid them when the award is raised (#1164)', () => {
    const share = [{ fundId: 'a', amountMinor: 750_050 }];
    const paid = flow('paid', '2026-09-01', 375_025, 'spent');
    const before = fundFlows(
      { amountMinor: 750_050, undatedMinor: 0, flows: [paid, flow('next', '2027-03-01', 375_025)] },
      share,
      new Map(),
    );
    // Something due before the last payment was made is still only due.
    const late = flow('late', '2026-08-01', 150_025);
    const raised = {
      amountMinor: 900_075,
      undatedMinor: 0,
      flows: [late, paid, flow('next', '2027-03-01', 375_025)],
    };
    const after = fundFlows(raised, share, new Map());
    const spentIn = (flows: readonly FundFlow[]) =>
      figuresOf(
        flows.filter((part) => part.fundId === 'a'),
        null,
      ).spentMinor;
    expect(spentIn(before)).toBe(375_025);
    expect(spentIn(after)).toBe(375_025);
    // Only what no fund covers has none, and it is not in what was paid.
    expect(totalOf(after, null)).toBe(150_025);
    expect(after.filter((part) => part.fundId === null)).toMatchObject([
      { flowId: 'next', state: 'promised' },
    ]);
    // What comes back goes back to the fund that paid it.
    const back = flow('back', '2026-10-01', 100_000, 'returned');
    const returned = fundFlows({ ...raised, flows: [...raised.flows, back] }, share, new Map());
    expect(spentIn(returned)).toBe(275_025);
  });

  it('give money paid back to the funds it came from, in proportion', () => {
    const use = {
      amountMinor: 1000,
      undatedMinor: 0,
      flows: [
        flow('paid', '2027-05-01', 1000, 'spent'),
        flow('back', '2027-09-01', 100, 'returned'),
      ],
    };
    const flows = fundFlows(
      use,
      [
        { fundId: 'a', amountMinor: 750 },
        { fundId: 'b', amountMinor: 250 },
      ],
      new Map(),
    );
    expect(
      figuresOf(
        flows.filter((part) => part.fundId === 'a'),
        1000,
      ),
    ).toEqual({
      budgetMinor: 1000,
      spentMinor: 675,
      promisedMinor: 0,
      freeMinor: 325,
    });
  });
});

describe('whether the funds cover a use', () => {
  const share = (amountMinor: number) => [{ fundId: 'a', amountMinor }];

  it('says none, short, over or matched, and leaves a closed one as it was funded', () => {
    const use = { amountMinor: 100, closed: false };
    expect(stateOf(use, [])).toBe('none');
    expect(stateOf(use, share(99))).toBe('short');
    expect(stateOf(use, share(101))).toBe('over');
    expect(stateOf(use, share(100))).toBe('matched');
    expect(stateOf({ amountMinor: 60, closed: true }, share(100))).toBe('matched');
  });
});

describe('the checks on a fund', () => {
  const fund = {
    uses: ['grants'] as const,
    programmeIds: ['p1'],
    spendFrom: '2027-04-01',
    spendBy: '2028-03-31',
    askDonor: false,
  };
  const use = { use: 'grants', programmeId: 'p1' } as const;

  it('find nothing for a use that fits', () => {
    expect(
      useProblems(
        fund,
        use,
        ['2027-04-01', '2028-03-31'],
        [{ budgetMinor: 10, freeMinor: 0 }],
        null,
      ),
    ).toEqual([]);
  });

  it('find each thing the fund is limited to', () => {
    expect(
      useProblems(
        fund,
        { use: 'activities', programmeId: null },
        ['2027-03-31', '2028-04-01'],
        [
          { budgetMinor: 10, freeMinor: -1 },
          { budgetMinor: null, freeMinor: null },
        ],
        -1,
      ),
    ).toEqual([
      'before_start',
      'after_end',
      'other_programme',
      'other_use',
      'over_budget',
      'no_budget',
      'over_left',
    ]);
  });
});

describe('a fund month by month', () => {
  const part = (on: string | null, amountMinor: number, state: FundFlow['state']): FundFlow => ({
    fundId: 'a',
    flowId: null,
    on,
    amountMinor,
    state,
  });

  it('leaves no month out between the first and the last, and no undated money in', () => {
    expect(
      byMonth(
        [
          part('2027-11-05', 100, 'spent'),
          part('2028-01-31', 40, 'promised'),
          part('2028-01-02', 10, 'returned'),
          part(null, 999, 'promised'),
        ],
        // Each counts in the month it was received or went back, whenever the bank had it.
        [
          {
            kind: 'gift',
            on: '2027-10-09',
            bankedOn: '2027-11-02',
            giftBankedOn: '2027-11-02',
            amountMinor: 300,
            state: 'received',
            count: 2,
          },
          {
            kind: 'gift',
            on: '2027-12-01',
            bankedOn: null,
            giftBankedOn: null,
            amountMinor: 50,
            state: 'given_back',
            count: 1,
          },
          // A fee is no income: it changes no month, and makes none.
          {
            kind: 'fee',
            on: '2027-10-12',
            bankedOn: '2027-10-12',
            giftBankedOn: '2027-10-12',
            amountMinor: 9,
            state: 'received',
            count: 1,
          },
          {
            kind: 'fee',
            on: '2028-03-02',
            bankedOn: '2028-03-02',
            giftBankedOn: '2028-03-02',
            amountMinor: 4,
            state: 'given_back',
            count: 1,
          },
        ],
      ),
    ).toEqual([
      { month: '2027-10', receivedMinor: 300, spentMinor: 0, promisedMinor: 0 },
      { month: '2027-11', receivedMinor: 0, spentMinor: 100, promisedMinor: 0 },
      { month: '2027-12', receivedMinor: -50, spentMinor: 0, promisedMinor: 0 },
      { month: '2028-01', receivedMinor: 0, spentMinor: -10, promisedMinor: 40 },
    ]);
    expect(byMonth([], [])).toEqual([]);
  });

  it('shows every month of a period asked for', () => {
    const months = byMonth([part('2027-05-01', 5, 'spent')], [], {
      startsOn: '2027-04-01',
      endsOn: '2028-03-31',
    });
    expect(months).toHaveLength(12);
    expect(months[1]).toEqual({
      month: '2027-05',
      receivedMinor: 0,
      spentMinor: 5,
      promisedMinor: 0,
    });
  });
});
