// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  backDay,
  bankDay,
  feeRows,
  lessMistaken,
  payoutLines,
  sharedByDay,
  sharedClaim,
  wentBack,
  type ClaimedFund,
  type MovedGift,
  type PaidOutPart,
  type Reached,
} from './income.ts';

const fund = (fundId: string | null, donationsMinor: number, taxBackMinor = 0): ClaimedFund => ({
  fundId,
  donationsMinor,
  taxBackMinor,
});

const net = (parts: ReturnType<typeof sharedClaim>) =>
  parts.reduce((sum, part) => sum + (part.out ? -part.amountMinor : part.amountMinor), 0);

describe("a fund's part of a claim", () => {
  const paidOn = '2027-08-20';
  const days = [
    { giftBankedOn: '2027-05-10', amountMinor: 3333 },
    { giftBankedOn: '2027-07-10', amountMinor: 3333 },
    { giftBankedOn: null, amountMinor: 3334 },
  ];

  it('is shared between the days its gifts reached the bank, and comes to it exactly', () => {
    const shares = sharedByDay(1000, days, paidOn);
    expect(shares.map(({ giftBankedOn }) => giftBankedOn)).toEqual([
      '2027-05-10',
      '2027-07-10',
      null,
    ]);
    expect(shares.reduce((sum, { amountMinor }) => sum + amountMinor, 0)).toBe(1000);
  });

  it('goes by the day it was paid where it has no gift to follow', () => {
    expect(sharedByDay(300, [], paidOn)).toEqual([{ giftBankedOn: paidOn, amountMinor: 300 }]);
  });
});

describe('what HMRC pays on a claim', () => {
  it('goes to each fund as the gifts did', () => {
    expect(sharedClaim(2500, [fund('coast', 6000), fund(null, 4000)])).toEqual([
      { fundId: 'coast', amountMinor: 1500, out: false },
      { fundId: null, amountMinor: 1000, out: false },
    ]);
  });

  it('adds up to what arrived, to the penny, though it is not what was claimed', () => {
    const parts = sharedClaim(1000, [fund('a', 3333), fund('b', 3333), fund('c', 3334)]);
    expect(parts.map((part) => part.amountMinor).toSorted()).toEqual([333, 333, 334]);
    expect(net(parts)).toBe(1000);
  });

  it('takes tax given back from the fund the gift was for', () => {
    // 100.00 of tax was claimed, less 5.00 on a gift since paid back.
    const parts = sharedClaim(9500, [fund('coast', 40000), fund('hall', 0, 500)]);
    expect(parts).toEqual([
      { fundId: 'coast', amountMinor: 10000, out: false },
      { fundId: 'hall', amountMinor: 500, out: true },
    ]);
    expect(net(parts)).toBe(9500);
  });

  it('follows no fund where the claim has no gifts of its own', () => {
    expect(sharedClaim(0, [fund('hall', 0, 500)])).toEqual([]);
    expect(sharedClaim(300, [])).toEqual([{ fundId: null, amountMinor: 300, out: false }]);
  });
});

describe('a gift that went back', () => {
  const gift = (change: Partial<MovedGift>): MovedGift => ({
    id: 'first',
    replacesId: null,
    fundId: 'coast',
    currency: 'GBP',
    receivedOn: '2026-11-01',
    amountMinor: 5000,
    methodKey: 'card',
    depositId: null,
    backOn: null,
    reached: { paidInOn: null, paidOut: false, payoutOn: null },
    ...change,
  });

  it('went back whole, on the day the service said', () => {
    expect(wentBack([gift({ backOn: '2026-12-01' })])).toMatchObject([
      { on: '2026-12-01', amountMinor: 5000, movedTo: null },
    ]);
  });

  it('went back only in part where some of it was kept', () => {
    const kept = gift({ id: 'second', replacesId: 'first', amountMinor: 3000 });
    expect(wentBack([gift({ backOn: '2026-12-01' }), kept])).toMatchObject([
      { amountMinor: 2000, movedTo: null },
    ]);
  });

  it('moves what was kept, where that is now for another fund', () => {
    const kept = gift({ id: 'second', replacesId: 'first', amountMinor: 3000, fundId: 'hall' });
    const [back] = wentBack([gift({ backOn: '2026-12-01' }), kept]);
    expect(back).toMatchObject({ amountMinor: 2000, movedTo: { fundId: 'hall' } });
  });

  it('counts only the part paid back, where what was kept was recorded by mistake', () => {
    // 3000 was kept at first and then taken out as no gift, so it is not among the gifts.
    const moved = lessMistaken([gift({ backOn: '2026-12-01' })], new Map([['first', 3000]]));
    expect(moved).toMatchObject([{ id: 'first', amountMinor: 2000 }]);
    expect(wentBack(moved)).toMatchObject([{ on: '2026-12-01', amountMinor: 2000 }]);
  });

  it('takes a mistake off every gift before it, so that what went back of each is the same', () => {
    const second = gift({ id: 'second', replacesId: 'first', amountMinor: 3000 });
    const moved = lessMistaken(
      [gift({ backOn: '2026-12-01' }), { ...second, backOn: '2027-01-05' }],
      new Map([['second', 1000]]),
    );
    expect(moved.map(({ id, amountMinor }) => [id, amountMinor])).toEqual([
      ['first', 4000],
      ['second', 2000],
    ]);
    expect(wentBack(moved).map(({ on, amountMinor }) => [on, amountMinor])).toEqual([
      ['2026-12-01', 2000],
      ['2027-01-05', 2000],
    ]);
  });

  it('leaves the gifts as they are with no mistake among what was kept', () => {
    const gifts = [gift({ backOn: '2026-12-01' })];
    expect(lessMistaken(gifts, new Map())).toEqual(gifts);
  });
});

describe('the day a gift reached the bank', () => {
  const reached = (change: Partial<Reached> = {}): Reached => ({
    paidInOn: null,
    paidOut: false,
    payoutOn: null,
    ...change,
  });

  it('is the day of the payout it is in, and not the day it was received', () => {
    const inPayout = reached({ paidOut: true, payoutOn: '2027-04-02' });
    expect(bankDay('2027-03-30', [inPayout])).toBe('2027-04-02');
  });

  it('is the day of the paying-in slip it is on', () => {
    expect(bankDay('2027-03-30', [reached({ paidInOn: '2027-04-02' })])).toBe('2027-04-02');
  });

  it('is not known while a payout has yet to bring it', () => {
    expect(bankDay('2027-03-30', [reached({ paidOut: true })])).toBeNull();
  });

  it('is the day it was received for a gift on no slip and in no payout', () => {
    expect(bankDay('2027-03-30', [reached()])).toBe('2027-03-30');
    expect(bankDay('2027-03-30', [])).toBe('2027-03-30');
  });

  it('is that of the whole gift, where part went back and the payment is held by what is left', () => {
    const whole = reached();
    const left = reached({ paidOut: true, payoutOn: '2027-04-02' });
    expect(bankDay('2027-03-30', [whole, left])).toBe('2027-04-02');
    // The whole was on a slip before part of it went back.
    expect(bankDay('2027-03-30', [reached({ paidInOn: '2027-04-05' }), reached()])).toBe(
      '2027-04-05',
    );
  });
});

describe('the day money that went back left the bank', () => {
  it('is the day the payout that took it arrived, and not known until it has', () => {
    expect(backDay('2027-05-10', '2027-05-14', '2027-04-02')).toBe('2027-05-14');
    expect(backDay('2027-05-10', null, '2027-04-02')).toBeNull();
  });

  it('is the day somebody said, for money given back by hand', () => {
    expect(backDay('2027-05-10', undefined, '2027-04-02')).toBe('2027-05-10');
  });

  it('is not known for a gift that has yet to reach the bank itself', () => {
    expect(backDay('2027-05-10', undefined, null)).toBeNull();
  });
});

describe('the fees a payment service or the bank kept', () => {
  const sum = (on: string, amountMinor: number, count = 1) => ({
    on,
    currency: 'GBP',
    amountMinor,
    count,
  });

  it('are rows of their own for no fund, on the day they left the bank', () => {
    expect(feeRows([sum('2027-04-02', 290, 3)])).toEqual([
      {
        kind: 'fee',
        fundId: null,
        on: '2027-04-02',
        bankedOn: '2027-04-02',
        giftBankedOn: '2027-04-02',
        amountMinor: 290,
        currency: 'GBP',
        state: 'received',
        count: 3,
      },
    ]);
  });

  it('are above zero, charged apart from returned', () => {
    const rows = feeRows([
      sum('2027-04-02', 290, 3),
      sum('2027-04-02', 60),
      sum('2027-04-02', -45),
      sum('2027-04-09', -10),
      sum('2027-04-09', 0),
    ]);
    expect(
      rows.map(({ on, state, amountMinor, count }) => [on, state, amountMinor, count]),
    ).toEqual([
      ['2027-04-02', 'received', 350, 4],
      ['2027-04-02', 'given_back', 45, 1],
      ['2027-04-09', 'given_back', 10, 1],
    ]);
  });

  it('are kept apart by currency', () => {
    const rows = feeRows([sum('2027-04-02', 100), { ...sum('2027-04-02', 30), currency: 'EUR' }]);
    expect(rows.map(({ currency, amountMinor }) => [currency, amountMinor])).toEqual([
      ['GBP', 100],
      ['EUR', 30],
    ]);
  });
});

describe('the lines of a payout', () => {
  const part = (change: Partial<PaidOutPart>): PaidOutPart => ({
    id: 'one',
    kind: 'payment',
    leftOut: false,
    amountMinor: 1000,
    feeMinor: 0,
    fundId: 'coast',
    ...change,
  });
  const comesTo = (lines: ReturnType<typeof payoutLines>) =>
    lines.reduce((sum, line) => sum + (line.out ? -line.amountMinor : line.amountMinor), 0);

  it('put the whole gift in its fund and the fee in none', () => {
    const lines = payoutLines(970, [part({ feeMinor: 30 })]);
    expect(lines).toMatchObject([
      { kind: 'gift', amountMinor: 1000, out: false, fundId: 'coast' },
      { kind: 'fee', amountMinor: 30, out: true, fundId: null },
    ]);
  });

  it('always come to what reached the bank', () => {
    const lines = payoutLines(1200, [
      part({}),
      part({ id: 'two', leftOut: true }),
      part({ id: 'three', kind: 'refund', amountMinor: -500, feeMinor: -10 }),
    ]);
    expect(lines.map(({ kind, fundId }) => [kind, fundId])).toEqual([
      ['gift', 'coast'],
      ['other', null],
      ['refund', 'coast'],
      ['fee', null],
      ['other', null],
    ]);
    expect(comesTo(lines)).toBe(1200);
  });
});
