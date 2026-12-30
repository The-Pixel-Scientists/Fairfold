// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One endowed fund over nine months, worked out by hand in pounds and
// pence. Every figure below was added up on paper from the entries, in the
// order they are listed, and the same example is in docs/admin/donor-funds.md.
//
//   31 March   the accounts say £100,000.00, of which £90,000.00 is capital
//   10 April   a gift of £10,000.00, to the capital
//   20 May     Gift Aid of £2,500.00, to the capital
//   30 June    investment income of £1,200.00, to spend
//    5 July    charge for April to June, £426.38
//              £113,700.00 at 1.5% a year is £1,705.50, and a quarter of it £426.375
//   15 July    £4,000.00 paid to a grantee, with £2,000.00 due in January
//   30 Sept    investments lose £3,300.00 of the capital
//    1 October £4,000.00 of the capital is released to spend
//    5 October charge for July to September, £397.40
//              £105,973.62 at 1.5% a year is £1,589.6043, and a quarter of it £397.401…
//    1 Nov     the grantee pays back £150.00
//   31 Dec     the accounts say £105,800.00, of which £95,250.00 is capital:
//              £73.78 more than Fairfold had made it, £50.00 of it capital

import { describe, expect, it } from 'vitest';

import {
  chargeGivenBack,
  chargeRuleInputSchema,
  fundChargeInputSchema,
  rateWords,
  stretchAt,
  stretchesOver,
  workedCharge,
  type ChargeRule,
} from './charges.ts';
import { donorViewInputSchema, latestViews } from './donor-views.ts';
import {
  chargeIn,
  entryInputSchema,
  entryMovement,
  giftsChangedFrom,
  giftsMovedTo,
  giftsToCapitalOn,
  incomeMovement,
  mostToMove,
  spendable,
  standingOn,
  type AccountsFigure,
  type Entry,
} from './held.ts';
import { expectedOn, leftOf, movementsOf, type Held, type Income } from './left.ts';
import { useProblems, type FundFlow } from './position.ts';
import { startsAfter, statementSums } from './statement.ts';

const pounds = (amount: number) => Math.round(amount * 100);

let count = 0;
const entry = (kind: Entry['kind'], on: string, amount: number, onCapital = false): Entry => ({
  id: String((count += 1)),
  kind,
  on,
  amountMinor: pounds(amount),
  onCapital,
});

const start: AccountsFigure = {
  asAt: '2026-03-31',
  amountMinor: pounds(100_000),
  promisedMinor: 0,
  capitalMinor: pounds(90_000),
  leftOut: [],
};
const winter: AccountsFigure = {
  ...start,
  asAt: '2026-12-31',
  amountMinor: pounds(105_800),
  capitalMinor: pounds(95_250),
};
const incomes: Income[] = [
  {
    kind: 'gift',
    on: '2026-04-10',
    bankedOn: '2026-04-10',
    giftBankedOn: '2026-04-10',
    amountMinor: pounds(10_000),
    state: 'received',
    count: 1,
  },
  {
    kind: 'gift_aid',
    on: '2026-05-20',
    bankedOn: '2026-05-20',
    giftBankedOn: '2026-05-20',
    amountMinor: pounds(2500),
    state: 'received',
    count: 1,
  },
];
const flow = (on: string, amount: number, state: FundFlow['state']) => ({
  on,
  amountMinor: pounds(amount),
  state,
});
const flows = [
  flow('2026-07-15', 4000, 'spent'),
  flow('2027-01-15', 2000, 'promised'),
  flow('2026-11-01', 150, 'returned'),
];
const summer = entry('charge', '2026-07-05', 426.38);
const autumn = entry('charge', '2026-10-05', 397.4);
const held = (...entries: Entry[]): Held => ({
  keepsCapital: true,
  giftsToCapital: true,
  giftsToCapitalChangedOn: [],
  moved: entries.map(entryMovement),
});
const all = held(
  entry('income', '2026-06-30', 1200),
  summer,
  entry('loss', '2026-09-30', 3300, true),
  entry('release', '2026-10-01', 4000),
  autumn,
);
const movements = movementsOf(flows, incomes, all);
const at = (day: string) => {
  const standing = standingOn(day, [start], movements, true);
  return [standing?.totalMinor, standing?.capitalMinor];
};

const share: Pick<ChargeRule, 'basis' | 'rate' | 'amountMinor' | 'measured' | 'every'> = {
  basis: 'held',
  rate: 150,
  amountMinor: null,
  measured: 'end',
  every: 'quarter',
};
const nothing = { beforeMinor: null, afterMinor: null, giftsMinor: 0 };

describe('an endowed fund, against sums worked out by hand', () => {
  it('has the total and the capital right after every entry', () => {
    expect(at('2026-03-31')).toEqual([pounds(100_000), pounds(90_000)]);
    expect(at('2026-04-10')).toEqual([pounds(110_000), pounds(100_000)]);
    expect(at('2026-05-20')).toEqual([pounds(112_500), pounds(102_500)]);
    expect(at('2026-06-30')).toEqual([pounds(113_700), pounds(102_500)]);
    expect(at('2026-07-05')).toEqual([pounds(113_273.62), pounds(102_500)]);
    expect(at('2026-07-15')).toEqual([pounds(109_273.62), pounds(102_500)]);
    expect(at('2026-09-30')).toEqual([pounds(105_973.62), pounds(99_200)]);
    expect(at('2026-10-01')).toEqual([pounds(105_973.62), pounds(95_200)]);
    expect(at('2026-10-05')).toEqual([pounds(105_576.22), pounds(95_200)]);
    expect(at('2026-11-01')).toEqual([pounds(105_726.22), pounds(95_200)]);
  });

  it('charges each quarter a quarter of the yearly share, to the nearest penny', () => {
    expect(
      workedCharge(share, { index: 0 }, { ...nothing, afterMinor: at('2026-06-30')[0] ?? null }),
    ).toEqual({ baseMinor: pounds(113_700), amountMinor: summer.amountMinor });
    expect(
      workedCharge(share, { index: 1 }, { ...nothing, afterMinor: at('2026-09-30')[0] ?? null }),
    ).toEqual({ baseMinor: pounds(105_973.62), amountMinor: autumn.amountMinor });
  });

  it('says what is left, and leaves the capital out of what may be spent', () => {
    expect(leftOf(start, flows, incomes, all)).toEqual({
      asAt: '2026-03-31',
      startMinor: pounds(100_000),
      receivedMinor: pounds(12_500),
      investedMinor: pounds(-2100),
      chargedMinor: pounds(823.78),
      chargesInMinor: 0,
      spentMinor: pounds(3850),
      leftMinor: pounds(105_726.22),
      keepsCapital: true,
      capitalMinor: pounds(95_200),
      promisedMinor: pounds(2000),
      // 105,726.22 less 95,200.00 of capital less 2,000.00 promised.
      afterMinor: pounds(8526.22),
    });
  });

  it('compares a newer balance with the charges counted', () => {
    expect(expectedOn('2026-12-31', start, flows, incomes, all)).toEqual({
      totalMinor: pounds(105_726.22),
      capitalMinor: pounds(95_200),
    });
  });

  it('gives a statement that adds up, with what the accounts knew better on its own line', () => {
    const sums = statementSums(
      { before: '2026-03-31', to: '2026-12-31' },
      [winter, start],
      movements,
      true,
    );
    expect(sums).toEqual({
      opening: { totalMinor: pounds(100_000), capitalMinor: pounds(90_000) },
      lines: [
        { kind: 'gift', totalMinor: pounds(10_000), capitalMinor: pounds(10_000) },
        { kind: 'gift_aid', totalMinor: pounds(2500), capitalMinor: pounds(2500) },
        { kind: 'income', totalMinor: pounds(1200), capitalMinor: 0 },
        { kind: 'loss', totalMinor: pounds(-3300), capitalMinor: pounds(-3300) },
        { kind: 'returned', totalMinor: pounds(150), capitalMinor: 0 },
        { kind: 'spent', totalMinor: pounds(-4000), capitalMinor: 0 },
        { kind: 'charge', totalMinor: pounds(-823.78), capitalMinor: 0 },
        { kind: 'release', totalMinor: 0, capitalMinor: pounds(-4000) },
        { kind: 'difference', totalMinor: pounds(73.78), capitalMinor: pounds(50) },
      ],
      closing: { totalMinor: pounds(105_800), capitalMinor: pounds(95_250) },
      differences: [{ on: '2026-12-31', totalMinor: pounds(73.78) }],
    });
  });

  it('gives statements for any two days that add up and follow on from each other', () => {
    const days = [
      '2026-03-31',
      '2026-05-20',
      '2026-06-30',
      '2026-10-01',
      '2026-12-31',
      '2027-02-01',
    ];
    for (const [index, before] of days.entries()) {
      for (const to of days.slice(index + 1)) {
        const sums = statementSums({ before, to }, [start, winter], movements, true);
        const add = (read: (line: { totalMinor: number; capitalMinor: number | null }) => number) =>
          (sums === null ? 0 : read(sums.opening)) +
          (sums?.lines ?? []).reduce((all, line) => all + read(line), 0);
        expect(add((line) => line.totalMinor)).toBe(sums?.closing.totalMinor);
        expect(add((line) => line.capitalMinor ?? NaN)).toBe(sums?.closing.capitalMinor);
        const next = statementSums(
          { before: to, to: '2027-03-01' },
          [start, winter],
          movements,
          true,
        );
        expect(next?.opening).toEqual(sums?.closing);
      }
    }
  });
});

describe('a figure from the accounts and what they did not have yet', () => {
  const charge = entry('charge', '2026-03-31', 200);
  const book = { ...start, amountMinor: pounds(10_000), capitalMinor: null };
  const plain: Held = {
    keepsCapital: false,
    giftsToCapital: false,
    giftsToCapitalChangedOn: [],
    moved: [entryMovement(charge)],
  };

  it('takes a charge dated that day to be in it already', () => {
    expect(leftOf(book, [], [], plain)?.leftMinor).toBe(pounds(10_000));
  });

  it('takes the charge off once where the accounts had still to post it', () => {
    const missed = { ...book, leftOut: [entryMovement(charge)] };
    expect(leftOf(missed, [], [], plain)?.leftMinor).toBe(pounds(9800));
    // The next balance has it, and nothing is said to be different.
    const before = { ...book, asAt: '2026-02-28' };
    expect(expectedOn('2026-03-31', before, [], [], plain).totalMinor).toBe(pounds(9800));
    const sums = statementSums(
      { before: '2026-02-28', to: '2026-04-30' },
      [before, missed],
      plain.moved,
      false,
    );
    expect(sums?.differences).toEqual([]);
    expect(sums?.closing.totalMinor).toBe(pounds(9800));
  });

  it('puts the charge in the fund it was paid to, once', () => {
    const general: Held = { ...plain, moved: [chargeIn({ ...charge, on: '2026-04-02' })] };
    const left = leftOf(book, [], [], general);
    expect([left?.chargesInMinor, left?.chargedMinor, left?.leftMinor]).toEqual([
      pounds(200),
      0,
      pounds(10_200),
    ]);
  });
});

describe('capital', () => {
  it('is not known, and never nothing, where nobody has said how much there is', () => {
    const unsaid = { ...start, capitalMinor: null };
    expect(leftOf(unsaid, flows, incomes, all)?.capitalMinor).toBeNull();
    const sums = statementSums(
      { before: '2026-03-31', to: '2026-12-31' },
      [unsaid],
      movements,
      true,
    );
    expect(sums?.lines.every((line) => line.capitalMinor === null)).toBe(true);
    expect(sums?.lines.some((line) => line.kind === 'release')).toBe(false);
  });

  it('can be more than the whole, where what may be spent is overspent', () => {
    const over = leftOf({ ...start, amountMinor: pounds(80_000) }, [], [], held());
    expect([over?.leftMinor, over?.capitalMinor, over?.afterMinor]).toEqual([
      pounds(80_000),
      pounds(90_000),
      pounds(-10_000),
    ]);
  });

  it('below nothing never adds to what may be spent', () => {
    // A loss of £600.00 on £500.00 of capital, in a fund of £1,000.00.
    const after = { totalMinor: pounds(400), capitalMinor: pounds(-100) };
    expect(spendable(after, true)).toBe(pounds(400));
  });

  it('is released only as far as there is some, from that day to the next balance', () => {
    const [first, second] = [
      { ...start, asAt: '2026-03-31', amountMinor: pounds(1000), capitalMinor: pounds(500) },
      { ...start, asAt: '2026-06-30', amountMinor: pounds(1000), capitalMinor: pounds(120) },
    ];
    const moves = [
      entryMovement(entry('loss', '2026-05-10', 50, true)),
      entryMovement(entry('release', '2026-05-20', 300)),
      entryMovement(entry('gain', '2026-07-05', 30, true)),
    ];
    const most = (kind: 'release' | 'keep', on: string) =>
      mostToMove(kind, on, [second, first], moves);
    // £500.00 on 1 May, less £50.00 lost and £300.00 released later that month, leaves £150.00.
    expect(most('release', '2026-05-01')).toBe(pounds(150));
    // The balance for 30 June has whatever was released that day in it, and starts again from it.
    expect(most('release', '2026-06-30')).toBe(pounds(150));
    expect(most('release', '2026-07-01')).toBe(pounds(120));
    expect(most('release', '2026-07-05')).toBe(pounds(150));
    // £500.00 could be spent until £300.00 of capital was released. The loss was the capital's.
    expect(most('keep', '2026-05-01')).toBe(pounds(500));
    expect(most('keep', '2026-05-20')).toBe(pounds(800));
    expect(most('release', '2026-03-31')).toBeNull();
    expect(
      mostToMove('release', '2026-05-01', [{ ...first, capitalMinor: null }], moves),
    ).toBeNull();
  });

  it('grows with a gift only in a fund whose gifts go to it', () => {
    const [gift] = incomes;
    if (gift === undefined) throw new Error('There is no gift.');
    const to = (keepsCapital: boolean, giftsToCapital: boolean) =>
      incomeMovement(gift, { keepsCapital, giftsToCapital, giftsToCapitalChangedOn: [] })
        .capitalMinor;
    expect([to(true, true), to(true, false), to(false, true)]).toEqual([pounds(10_000), 0, 0]);
    expect(
      incomeMovement(
        { ...gift, state: 'given_back' },
        { keepsCapital: true, giftsToCapital: true, giftsToCapitalChangedOn: [] },
      ),
    ).toEqual({
      kind: 'gift_back',
      on: '2026-04-10',
      totalMinor: pounds(-10_000),
      capitalMinor: pounds(-10_000),
    });
  });
});

describe('a change to whether gifts add to the capital', () => {
  const change = (
    now: { giftsToCapital: boolean; giftsToCapitalChangedOn: string[] },
    next: boolean,
    from: string | null,
  ) => ({ giftsToCapital: next, giftsToCapitalChangedOn: giftsChangedFrom(now, next, from) });
  const never = { giftsToCapital: false, giftsToCapitalChangedOn: [] as string[] };
  const answers = (rules: typeof never, ...days: string[]) =>
    days.map((day) => giftsToCapitalOn(rules, day));

  it('covers gifts from its first day, and leaves those before it', () => {
    const on = change(never, true, '2026-06-01');
    expect(answers(on, '2026-05-31', '2026-06-01', '2026-12-31')).toEqual([false, true, true]);
    const off = change(on, false, '2026-09-01');
    expect(off.giftsToCapitalChangedOn).toEqual(['2026-06-01', '2026-09-01']);
    expect(answers(off, '2026-05-31', '2026-06-01', '2026-08-31', '2026-09-01')).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  it('replaces any change after its first day', () => {
    const on = change(never, true, '2026-06-01');
    expect(change(on, false, '2026-06-01')).toEqual(never);
    expect(change(on, false, '2026-03-01')).toEqual(never);
    const off = change(on, false, '2026-09-01');
    expect(change(off, true, '2026-07-01').giftsToCapitalChangedOn).toEqual(['2026-06-01']);
  });

  it('can have its first day put right', () => {
    const on = change(never, true, '2026-06-01');
    expect(giftsMovedTo(on, '2026-07-01')).toEqual(['2026-07-01']);
    expect(giftsMovedTo(on, '2026-06-01')).toEqual(['2026-06-01']);
    const off = change(on, false, '2026-09-01');
    expect(giftsMovedTo(off, '2026-08-01')).toEqual(['2026-06-01', '2026-08-01']);
    // Before the change that went before it, that one never happened.
    expect(giftsMovedTo(off, '2026-05-01')).toEqual([]);
    expect(giftsMovedTo(never, '2026-05-01')).toEqual([]);
  });

  it('sends a gift given back, and its Gift Aid, where the gift went', () => {
    const rules = { keepsCapital: true, ...change(never, true, '2026-07-01') };
    const moved = (
      kind: 'gift' | 'gift_aid',
      state: Income['state'],
      giftBankedOn: string | null,
    ) =>
      incomeMovement(
        { kind, state, bankedOn: '2026-08-10', giftBankedOn, amountMinor: pounds(300) },
        rules,
      ).capitalMinor;
    expect(moved('gift', 'given_back', '2026-05-10')).toBe(0);
    expect(moved('gift', 'given_back', '2026-07-10')).toBe(pounds(-300));
    expect(moved('gift_aid', 'received', '2026-05-10')).toBe(0);
    expect(moved('gift_aid', 'received', '2026-07-10')).toBe(pounds(300));
    // A gift still to reach the bank does so after any day that has been chosen.
    expect(moved('gift', 'given_back', null)).toBe(pounds(-300));
  });

  it('covers every gift where no day is given', () => {
    const on = change(never, true, '2026-06-01');
    expect(change(on, false, null)).toEqual(never);
  });
});

describe('gifts taken by a payment service', () => {
  // By hand. The accounts say £1,000.00 on 31 March.
  //   30 March  a gift of £200.00, which reached the bank on 2 April with £3.10 kept as a fee
  //   10 June   a gift of £50.00, received and at the bank that day
  //   28 June   a gift of £80.00, which reached the bank on 3 July with £1.40 kept
  //    9 July   £1.40 of fees given back
  //   20 July   a gift of £30.00 that has not reached the bank yet
  const banked = (
    kind: Income['kind'],
    on: string,
    bankedOn: string | null,
    amount: number,
    state: Income['state'] = 'received',
  ): Income => ({
    kind,
    on,
    bankedOn,
    giftBankedOn: bankedOn,
    amountMinor: pounds(amount),
    state,
    count: 1,
  });
  const rows = [
    banked('gift', '2026-03-30', '2026-04-02', 200),
    banked('fee', '2026-04-02', '2026-04-02', 3.1),
    banked('gift', '2026-06-10', '2026-06-10', 50),
    banked('gift', '2026-06-28', '2026-07-03', 80),
    banked('fee', '2026-07-03', '2026-07-03', 1.4),
    banked('fee', '2026-07-09', '2026-07-09', 1.4, 'given_back'),
    banked('gift', '2026-07-20', null, 30),
  ];
  const first = { ...start, amountMinor: pounds(1000), capitalMinor: null };
  const over = (before: string, to: string) =>
    statementSums({ before, to }, [first], movementsOf([], rows), false);

  it('are on the statement for the days they reached the bank, with the fees on a line', () => {
    expect(over('2026-03-31', '2026-06-30')).toMatchObject({
      opening: { totalMinor: pounds(1000) },
      lines: [
        { kind: 'gift', totalMinor: pounds(250) },
        { kind: 'fee', totalMinor: pounds(-3.1) },
      ],
      closing: { totalMinor: pounds(1246.9) },
    });
    expect(over('2026-06-30', '2026-09-30')).toMatchObject({
      opening: { totalMinor: pounds(1246.9) },
      lines: [
        { kind: 'gift', totalMinor: pounds(80) },
        { kind: 'fee', totalMinor: pounds(-1.4) },
        { kind: 'fee_back', totalMinor: pounds(1.4) },
      ],
      closing: { totalMinor: pounds(1326.9) },
    });
  });

  it('count in what is left before they reach the bank, and on no statement until then', () => {
    expect(leftOf(first, [], rows)).toMatchObject({
      receivedMinor: pounds(356.9),
      leftMinor: pounds(1356.9),
    });
    expect(over('2026-06-30', '2099-12-31')?.closing.totalMinor).toBe(pounds(1326.9));
  });

  it('never take a fee from the capital', () => {
    const [, fee] = rows;
    if (fee === undefined) throw new Error('There is no fee.');
    const rules = { keepsCapital: true, giftsToCapital: true, giftsToCapitalChangedOn: [] };
    expect(incomeMovement(fee, rules)).toMatchObject({
      kind: 'fee',
      totalMinor: pounds(-3.1),
      capitalMinor: 0,
    });
  });
});

describe('charges', () => {
  it('fall due once their last day is over, and never after the charge ended', () => {
    const term = { every: 'quarter', startsOn: '2026-04-01', endsOn: null } as const;
    expect(stretchesOver(term, '2026-06-30')).toEqual([]);
    expect(stretchesOver(term, '2026-10-01')).toEqual([
      { index: 0, from: '2026-04-01', to: '2026-06-30' },
      { index: 1, from: '2026-07-01', to: '2026-09-30' },
    ]);
    expect(stretchesOver({ ...term, endsOn: '2026-06-30' }, '2027-10-01')).toHaveLength(1);
    expect(stretchesOver({ ...term, endsOn: '2026-03-31' }, '2027-10-01')).toEqual([]);
  });

  it('begin on the same day of each month, through a leap February', () => {
    const term = { every: 'month', startsOn: '2028-01-28' } as const;
    expect([0, 1, 2].map((index) => stretchAt(term, index))).toEqual([
      { index: 0, from: '2028-01-28', to: '2028-02-27' },
      { index: 1, from: '2028-02-28', to: '2028-03-27' },
      { index: 2, from: '2028-03-28', to: '2028-04-27' },
    ]);
    expect(stretchAt({ every: 'year', startsOn: '2027-03-01' }, 0).to).toBe('2028-02-29');
  });

  it('share a set sum over a year to the penny', () => {
    const set = {
      ...share,
      basis: 'set',
      rate: null,
      measured: null,
      amountMinor: pounds(1000),
      every: 'month',
    } as const;
    const months = Array.from({ length: 24 }, (_, index) => workedCharge(set, { index }, nothing));
    // Four months at £83.34 and eight at £83.33.
    expect(months.slice(0, 5).map((month) => month?.amountMinor)).toEqual([
      8334, 8334, 8334, 8334, 8333,
    ]);
    for (const year of [months.slice(0, 12), months.slice(12)]) {
      expect(year.reduce((sum, month) => sum + (month?.amountMinor ?? 0), 0)).toBe(pounds(1000));
    }
    expect(months.every((month) => month?.baseMinor === null)).toBe(true);
  });

  it('take a share of gifts whole, however often it is charged', () => {
    const gifts = { ...share, basis: 'gifts', rate: 1000, measured: null } as const;
    // 10% of £333.35 is £33.335, which is £33.34.
    expect(workedCharge(gifts, { index: 0 }, { ...nothing, giftsMinor: 33_335 })).toEqual({
      baseMinor: 33_335,
      amountMinor: 3334,
    });
    expect(workedCharge(gifts, { index: 0 }, { ...nothing, giftsMinor: -500 })).toEqual({
      baseMinor: 0,
      amountMinor: 0,
    });
  });

  it('say what a share of gifts was on those given back, and only where more went back than came in', () => {
    const gifts = { basis: 'gifts', rate: 500 } as const;
    // 5% of £10,000.00 is £500.00.
    expect(chargeGivenBack(gifts, { giftsMinor: pounds(-10_000) })).toEqual({
      giftsMinor: pounds(10_000),
      chargeMinor: pounds(500),
    });
    expect(chargeGivenBack(gifts, { giftsMinor: 0 })).toBeNull();
    expect(chargeGivenBack({ ...gifts, basis: 'held' }, { giftsMinor: -1 })).toBeNull();
  });

  it('can be taken of the start, the end or halfway between', () => {
    const held = { beforeMinor: 100_000_00, afterMinor: 110_000_01, giftsMinor: 0 };
    const yearly = { ...share, rate: 200, every: 'year' } as const;
    expect(workedCharge({ ...yearly, measured: 'start' }, { index: 0 }, held)).toEqual({
      baseMinor: 100_000_00,
      amountMinor: 2000_00,
    });
    expect(workedCharge({ ...yearly, measured: 'average' }, { index: 0 }, held)).toEqual({
      // Halfway is £105,000.005, which is £105,000.01.
      baseMinor: 105_000_01,
      amountMinor: 2100_00,
    });
  });

  it('come to nothing on an empty fund, and cannot be worked out with no figure', () => {
    expect(workedCharge(share, { index: 0 }, { ...nothing, afterMinor: -5000 })).toEqual({
      baseMinor: 0,
      amountMinor: 0,
    });
    expect(workedCharge(share, { index: 0 }, nothing)).toBeNull();
    expect(
      workedCharge({ ...share, measured: 'average' }, { index: 0 }, { ...nothing, afterMinor: 5 }),
    ).toBeNull();
  });

  it('say their share in words', () => {
    expect([150, 200, 125, 5, 10_000].map(rateWords)).toEqual([
      '1.5%',
      '2%',
      '1.25%',
      '0.05%',
      '100%',
    ]);
  });

  it('need what their basis is worked out from, and nothing else', () => {
    const rule = {
      name: 'Administration',
      currency: 'GBP',
      basis: 'held',
      rate: 150,
      amountMinor: null,
      measured: 'end',
      countsGiftAid: false,
      every: 'quarter',
      fromCapital: false,
      toFundId: null,
    };
    const ok = (change: object) => chargeRuleInputSchema.safeParse({ ...rule, ...change }).success;
    expect(ok({})).toBe(true);
    expect(ok({ rate: null })).toBe(false);
    expect(ok({ measured: null })).toBe(false);
    expect(ok({ amountMinor: 100 })).toBe(false);
    expect(ok({ countsGiftAid: true })).toBe(false);
    expect(ok({ basis: 'gifts', measured: null, countsGiftAid: true })).toBe(true);
    expect(ok({ basis: 'set', rate: null, measured: null, amountMinor: 100 })).toBe(true);
    expect(ok({ rate: 0 })).toBe(false);
    expect(ok({ rate: 10_001 })).toBe(false);
  });
});

describe('a day in a year nobody meant', () => {
  it('is refused beside its field, and never reaches the database', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const said = (on: string) =>
      donorViewInputSchema.safeParse({ fundId: id, answer: 'agreed', on, note: '' }).success;
    const from = (startsOn: string) =>
      fundChargeInputSchema.safeParse({ ruleId: id, startsOn }).success;
    expect(
      ['1999-12-31', '2000-01-01', '2026-02-01', '2100-12-28', '2101-01-01'].map(said),
    ).toEqual([false, true, true, true, false]);
    expect(
      ['1999-12-28', '2000-01-01', '2026-02-01', '2100-12-28', '2101-01-01'].map(from),
    ).toEqual([false, true, true, true, false]);
  });
});

describe('an entry someone records', () => {
  const input = {
    kind: 'income',
    on: '2026-06-30',
    amountMinor: 100,
    onCapital: false,
    toFundId: null,
    note: '',
  };
  const ok = (change: object) => entryInputSchema.safeParse({ ...input, ...change }).success;

  it('says what a charge is for, and pays only a charge to another fund', () => {
    const toFundId = '0197a0b0-0000-7000-8000-000000000001';
    expect(ok({})).toBe(true);
    expect(ok({ kind: 'charge' })).toBe(false);
    expect(ok({ kind: 'charge', note: 'Setting up the fund.', toFundId })).toBe(true);
    expect(ok({ toFundId })).toBe(false);
    expect(ok({ kind: 'release', onCapital: true })).toBe(false);
    expect(ok({ amountMinor: 0 })).toBe(false);
  });
});

describe("a donor's view", () => {
  const view = (fundId: string, on: string, addedAt: string) => ({ fundId, on, addedAt });

  it('is the latest given, and the last recorded of a day', () => {
    const views = [
      view('a', '2026-06-01', '2026-06-01T09:00:00.000Z'),
      view('a', '2026-06-03', '2026-06-03T09:00:00.000Z'),
      view('a', '2026-06-03', '2026-06-04T09:00:00.000Z'),
      view('b', '2026-05-01', '2026-06-05T09:00:00.000Z'),
    ];
    const latest = latestViews(views);
    expect(latest.get('a')).toBe(views[2]);
    expect(latest.get('b')).toBe(views[3]);
  });

  it('warns where they declined, or were never asked about a grant they should be', () => {
    const fund = {
      uses: ['grants', 'costs'],
      programmeIds: [],
      spendFrom: null,
      spendBy: null,
    } as const;
    const grant = { use: 'grants', programmeId: null } as const;
    const found = (askDonor: boolean, answer: Parameters<typeof useProblems>[5]) =>
      useProblems({ ...fund, askDonor }, grant, [], [], null, answer);
    expect(found(true, null)).toEqual(['donor_not_asked']);
    expect(found(false, null)).toEqual([]);
    expect(found(false, 'declined')).toEqual(['donor_declined']);
    expect(found(true, 'agreed')).toEqual([]);
    expect(found(true, 'no_reply')).toEqual([]);
    expect(
      useProblems({ ...fund, askDonor: true }, { use: 'costs', programmeId: null }, [], [], null),
    ).toEqual([]);
  });
});

describe('where a statement can start', () => {
  it('is after the first figure from the accounts', () => {
    expect(startsAfter([winter, start])).toBe('2026-03-31');
    expect(startsAfter([])).toBeNull();
    expect(
      statementSums({ before: '2026-03-30', to: '2026-12-31' }, [start], movements, true),
    ).toBeNull();
  });
});
