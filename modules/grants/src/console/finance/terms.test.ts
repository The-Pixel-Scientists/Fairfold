// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { Terms } from '../../contracts/index.ts';
import { firstOf, newDatesWords, originalNote } from './terms.ts';

const day = (original: string | null, agreed: string | null = original) => ({
  original,
  agreed,
  actual: null,
});

const terms = (change: Partial<Terms>, end = day('2027-12-31')): Terms => ({
  currency: 'GBP',
  fixed: { at: '2026-12-03T10:00:00.000Z', because: 'agreement' },
  dates: {
    heldBy: 'grant',
    startsOn: day(null),
    endsOn: end,
    change: 'by_variation',
    mayEnterOriginal: false,
  },
  award: { originalMinor: 100, agreedMinor: 100, actualMinor: 0 },
  payments: { originalKnown: true, rows: [] },
  reports: [],
  budget: { originalKnown: true, rows: [] },
  updatedAt: null,
  ...change,
});

describe('what a grant says about its first terms', () => {
  it('follows what is agreed until they are kept, and never guesses afterwards', () => {
    expect(firstOf(terms({ fixed: null }), null, '2027-12-31')).toBe('2027-12-31');
    expect(firstOf(terms({}), null, '2027-12-31')).toBeNull();
    expect(firstOf(terms({}), '2027-10-31', '2027-12-31')).toBe('2027-10-31');
  });

  it('says when they were kept and why, and when nobody recorded the dates', () => {
    const kept =
      'The original was kept on 3 December 2026, when the grantee accepted the agreement.';
    expect(originalNote(terms({}))).toBe(kept);
    expect(originalNote(terms({}, day(null)))).toBe(
      `${kept} Nobody had recorded when the grant would start and end.`,
    );
    expect(originalNote(terms({ fixed: null }))).toMatch(/^Nothing is final yet/);
    // Sending a payment keeps them, whether or not it is ever paid (#1210).
    const sent = { at: '2026-12-03T10:00:00.000Z', because: 'payment' } as const;
    expect(originalNote(terms({ fixed: sent }))).toBe(
      'The original was kept on 3 December 2026, when the first payment was sent to Payments or recorded as paid.',
    );
    const earlier = { at: '2024-12-03T10:00:00.000Z', because: 'earlier' } as const;
    expect(originalNote(terms({ fixed: earlier }))).toMatch(/some of it is not recorded\.$/);
  });
});

describe('new dates in words', () => {
  it('names only what moves', () => {
    const dates = {
      startsBefore: '2027-01-01',
      startsAfter: '2027-01-01',
      endsBefore: '2027-12-31',
      endsAfter: '2028-03-31',
    };
    expect(newDatesWords(dates)).toBe('ends 31 Mar 2028, was 31 Dec 2027');
    expect(newDatesWords({ ...dates, startsAfter: '2027-02-01', endsBefore: null })).toBe(
      'starts 1 Feb 2027, was 1 Jan 2027; ends 31 Mar 2028',
    );
  });
});
