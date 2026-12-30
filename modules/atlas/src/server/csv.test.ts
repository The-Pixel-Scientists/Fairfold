// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { Facts } from '../contracts/index.ts';
import { csvOf, grantsFile } from './csv.ts';

const total = { grants: 5, amountMinor: 1_000_000, ownGrants: 3, ownAmountMinor: 500_000 };
const facts: Facts = {
  by: 'place',
  rows: [{ key: 'E12000001', label: 'North East', ...total }],
  moreRows: 0,
  total,
  currency: 'GBP',
  from: { year: 2025, name: '2025/26' },
  to: { year: 2026, name: '2026/27' },
  otherCurrency: 2,
  ownOtherCurrency: 1,
  hasOwn: true,
  credits: [],
};
const OTHERS = "2 of others' grants are in other currencies: counted, but not in the amounts.";
const OURS = '1 of your grants are in other currencies: counted, but not in the amounts.';

describe('csvOf', () => {
  it('says whose grants are counted and left out of the money', () => {
    const { csv } = csvOf(facts);
    expect(csv).toContain('North East,5,10000,3,5000');
    expect(csv).toContain(OTHERS);
    expect(csv).toContain(OURS);
  });

  it('says nothing of your own where the file has no column for them', () => {
    for (const change of [{ by: 'funder' }, { hasOwn: false }, { ownOtherCurrency: 0 }] as const) {
      expect(csvOf({ ...facts, ...change }).csv).not.toContain('your grants');
    }
  });

  it('writes names as the other lists do, and is the same file as before for plain ones', () => {
    const named = (label: string) =>
      csvOf({ ...facts, rows: [{ key: 'x', label, ...total }] }).csv.split('\r\n')[1];
    expect(named('North East')).toBe('North East,5,10000,3,5000');
    expect(named('  =Trust')).toBe("'  =Trust,5,10000,3,5000");
    expect(named('＝Trust')).toBe("'＝Trust,5,10000,3,5000");
    expect(named('Trust, "The"')).toBe('"Trust, ""The""",5,10000,3,5000');
    expect(csvOf(facts).csv).toBe(
      "\uFEFFPlace,Others' grants,Others' grants (GBP),Your grants,Your grants (GBP)\r\n" +
        'North East,5,10000,3,5000\r\n' +
        'Total,5,10000,3,5000\r\n' +
        '\r\n' +
        'Financial years 2025/26 to 2026/27\r\n' +
        `"${OTHERS}"\r\n"${OURS}"\r\n`,
    );
  });
});

describe('grantsFile', () => {
  const grant = {
    id: '018f0000-0000-7000-8000-000000000001',
    title: 'Youth club, "Tuesdays"',
    amountMinor: 800_050,
    currency: 'GBP',
    awardedOn: '2026-05-01',
    funder: '=Harbourlight',
    funderId: '018f0000-0000-7000-8000-000000000002',
    recipient: 'Tideway Youth Project',
    toIndividual: false,
    placeName: null,
    place: 'E12000001',
    reference: 'made-up-1',
    recipientReference: null,
    source: 'Made-up grants',
    licence: 'Made-up licence',
    licenceUrl: 'https://example.org/licence',
  } as const;
  const credit = {
    title: 'Made-up grants',
    credit: 'Contains made-up data.',
    licence: 'Made-up licence',
    licenceUrl: 'https://example.org/licence',
    loadedAt: '2026-06-01T03:00:00.000Z',
  };

  it('gives each grant its licence, and each source its credit and how old it is', () => {
    const { csv } = grantsFile('Tideway', [grant], false, [credit]);
    expect(csv).toContain(
      `"Youth club, ""Tuesdays""",'=Harbourlight,8000.5,GBP,2026-05-01,Tideway Youth Project,,North East,made-up-1,Made-up grants,Made-up licence,https://example.org/licence`,
    );
    expect(csv).toContain('Not every funder publishes.');
    expect(csv).toContain('Contains made-up data. Loaded on 2026-06-01.');
    expect(csv).not.toContain('too many');
    expect(grantsFile('Tideway', [grant], true, [credit]).csv).toContain('too many');
  });
});
