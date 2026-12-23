// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { tooLong } from './bid-view.ts';
import { median, tally, type BidFact } from './figures.ts';
import { fitScore, fundState } from './funds.ts';
import { signOffRequired } from './sign-off.ts';
import { yearName, yearOf } from './years.ts';

const bid = (change: Partial<BidFact>): BidFact => ({
  funder: { id: 'f', name: 'Harbourlight Foundation' },
  reason: null,
  ownerId: 'm',
  state: 'sent',
  currency: 'GBP',
  askedMinor: 100,
  awardedMinor: 0,
  sentOn: '2025-05-01',
  decidedOn: null,
  ...change,
});

describe('how bids have gone', () => {
  it('counts a bid as sent when it was sent, and as won when the answer came', () => {
    const bids = [
      bid({ state: 'won', awardedMinor: 80, decidedOn: '2026-05-01' }),
      bid({ state: 'lost', decidedOn: '2025-09-01' }),
      bid({ state: 'dropped', decidedOn: '2025-09-01' }),
      bid({ currency: 'EUR', askedMinor: 999 }),
    ];
    const during = (year: string) => tally(bids, 'GBP', (day) => day.startsWith(year));
    expect(during('2025')).toEqual({
      sent: 4,
      won: 0,
      lost: 1,
      winRate: 0,
      askedMinor: 300,
      wonMinor: 0,
    });
    expect(during('2026')).toMatchObject({ sent: 0, won: 1, winRate: 100, wonMinor: 80 });
    expect(during('2024').winRate).toBeNull();
  });

  it('says how long an answer usually takes by the middle one, not the average', () => {
    expect(median([])).toBeNull();
    expect(median([5, 300, 10])).toBe(10);
    expect(median([10, 20])).toBe(15);
  });

  it('names a financial year by the years it falls in', () => {
    expect([yearOf('2026-03-31', 4), yearOf('2026-04-01', 4), yearOf('2026-01-01', 1)]).toEqual([
      2025, 2026, 2026,
    ]);
    expect([yearName(2025, 4), yearName(1999, 4), yearName(2026, 1)]).toEqual([
      '2025/26',
      '1999/00',
      '2026',
    ]);
  });
});

describe('a fit check', () => {
  it('adds the answers up by how much each counts, leaving out what nobody knows', () => {
    expect(
      fitScore([
        { answer: 'yes', weight: 3 },
        { answer: 'partly', weight: 2 },
        { answer: 'no', weight: 1 },
        { answer: 'unsure', weight: 3 },
      ]),
    ).toBe(67);
    expect(fitScore([{ answer: 'unsure', weight: 1 }])).toBeNull();
  });
});

describe('a fund', () => {
  it('is open from its first day to the end of its last', () => {
    const state = (opensOn: string | null, closesOn: string | null) =>
      fundState({ opensOn, closesOn }, '2026-05-10', 28);
    expect(state(null, null)).toBe('all_year');
    expect(state('2026-05-11', null)).toBe('later');
    expect(state('2026-05-10', '2026-12-01')).toBe('open');
    expect(state(null, '2026-06-07')).toBe('closing');
    expect(state(null, '2026-05-10')).toBe('closing');
    expect(state(null, '2026-05-09')).toBe('closed');
  });
});

describe('what stands between a bid and being sent', () => {
  it('is an answer over its limit, in words or in characters', () => {
    expect(tooLong('one two  three', { kind: 'words', count: 3 })).toBe(false);
    expect(tooLong('one two three four', { kind: 'words', count: 3 })).toBe(true);
    expect(tooLong('1234', { kind: 'characters', count: 3 })).toBe(true);
    expect(tooLong(null, { kind: 'words', count: 1 })).toBe(false);
  });

  it('is a sign-off, by the organisation’s own rule', () => {
    const needs = (signOff: 'always' | 'over' | 'never', askedMinor: number, currency = 'GBP') =>
      signOffRequired(
        { signOff, signOffOverMinor: signOff === 'over' ? 1000 : null },
        { askedMinor, currency },
        'GBP',
      );
    expect([needs('always', 1), needs('never', 9999)]).toEqual([true, false]);
    expect([needs('over', 1000), needs('over', 1001)]).toEqual([false, true]);
    // An amount in another currency cannot be held against the line.
    expect(needs('over', 1, 'EUR')).toBe(true);
  });
});
