// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a page reads from a file, writes to one, and puts in a letter.

import { describe, expect, it } from 'vitest';

import { shippedFundraisingSettings, type ToThank } from '../contracts/index.ts';
import { scheduleFiles } from './claims/schedule-csv.ts';
import { noteNaming, readRows, splitName } from './import/rows.ts';
import { givenIn, writeLetter } from './thanks/letter.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('the rows of a file', () => {
  const read = (rows: string[][], headings = false) =>
    readRows(
      rows,
      { receivedOn: 0, amount: 1, name: 2, reference: 3, email: 4 },
      { headings, digits: 2, today: '2026-12-22' },
    );

  it('become gifts, with the same one twice marked', () => {
    const { read: gifts, unread } = read(
      [
        ['Date', 'Amount', 'Name', 'Ref'],
        ['20/12/2026', '25.00', 'Mary Ann Hepple', 'GP-1', 'mary@example.org'],
        ['20/12/2026', '25.00', 'Mary Ann Hepple', 'GP-1'],
        ['20/12/2026', '25.00', 'Someone', ''],
        ['20/12/2026', '25.00', 'Someone', ''],
      ],
      true,
    );
    expect(unread).toEqual([]);
    expect(gifts[0]).toEqual({
      line: 2,
      receivedOn: '2026-12-20',
      amountMinor: 2_500,
      reference: 'GP-1',
      note: '',
      name: 'Mary Ann Hepple',
      firstName: 'Mary Ann',
      lastName: 'Hepple',
      email: 'mary@example.org',
      repeated: false,
    });
    // Two cash gifts of the same size on one day are two gifts, unless a reference says otherwise.
    expect(gifts.map(({ repeated }) => repeated)).toEqual([false, true, false, false]);
  });

  it('that cannot be read say why, by the line a spreadsheet shows', () => {
    const { read: gifts, unread } = read([
      ['soon', '5'],
      ['23/12/2026', '5'],
      ['1/12/2026', '0.00'],
      ['1/12/2026', '-5'],
      ['1/12/2026', '5', '', '=cmd()'],
    ]);
    expect(gifts).toEqual([]);
    expect(unread).toEqual([
      { line: 1, why: '“soon” is not a day we can read.' },
      { line: 2, why: 'Its day has not come yet.' },
      { line: 3, why: '“0.00” is not an amount of money that came in.' },
      { line: 4, why: '“-5” is not an amount of money that came in.' },
      { line: 5, why: 'Its reference is too long, or has something odd in it.' },
    ]);
  });

  it('keep the name the file gave where the gift will not', () => {
    expect(splitName('Prince')).toEqual({ firstName: '', lastName: 'Prince' });
    expect(noteNaming({ note: 'For the hall', name: 'A Friend' })).toBe(
      'For the hall The file named A Friend.',
    );
    expect(noteNaming({ note: '', name: '' })).toBe('');
  });
});

describe('the files for HMRC', () => {
  const line = {
    title: 'Mrs',
    firstName: '=Ada',
    lastName: 'Morgan',
    house: '4',
    postcode: 'NF6 7RS',
    date: '06/05/26',
    amount: '10.05',
  };
  const schedule = (count: number) =>
    scheduleFiles({
      number: 7,
      charityName: 'Northfield',
      firstGiftOn: '2026-05-06',
      totalMinor: 0,
      adjustmentMinor: 0,
      lines: Array.from({ length: count }, () => line),
    });

  it('hold 1,000 lines each at most', () => {
    expect(schedule(1000).map(({ name }) => name)).toEqual(['gift-aid-claim-7.csv']);
    const files = schedule(1001);
    expect(files.map(({ name }) => name)).toEqual([
      'gift-aid-claim-7-part-1.csv',
      'gift-aid-claim-7-part-2.csv',
    ]);
    expect(files.map(({ text }) => text.trimEnd().split(/\r?\n/).length)).toEqual([1001, 2]);
  });

  it('have HMRC’s columns, and nothing a spreadsheet would run', () => {
    const [headings = '', first = ''] = schedule(1)[0]?.text.split(/\r?\n/) ?? [];
    expect(headings).toContain('Title,First name,Last name,House name or number,Postcode');
    expect(first).toMatch(/,Morgan,4,NF6 7RS,,,06\/05\/26,10\.05$/);
    expect(first).not.toMatch(/,=Ada/);
  });
});

describe('a thank-you letter', () => {
  const gift = (n: number, amountMinor: number, campaign: string | null, currency = 'GBP') => ({
    id: id(n),
    receivedOn: `2026-12-0${String(n)}`,
    amountMinor,
    currency: currency as 'GBP',
    campaign,
  });
  const donor: ToThank = {
    donor: { id: id(9), name: 'Ada Morgan', kind: 'person' },
    greeting: 'Ada',
    gifts: [gift(1, 5_000, 'Warm Winter'), gift(2, 2_550, null), gift(3, 1_000, null, 'EUR')],
    late: false,
    first: true,
    people: [],
  };

  it('adds up each currency on its own', () => {
    expect(givenIn(donor.gifts)).toBe('£75.50 and €10');
  });

  it('names the donor, each gift and who it is from', () => {
    const [template] = shippedFundraisingSettings.letters;
    if (template === undefined) throw new Error('No letter ships.');
    const { subject, body } = writeLetter(template, donor, 'Northfield Foundation');
    expect(subject).toBe('Thank you for your gift');
    expect(body).toContain('Dear Ada,');
    expect(body).toContain('£50 on 1 December 2026, Warm Winter\n£25.50 on 2 December 2026\n');
    expect(body).toContain('Northfield Foundation');
    expect(body).not.toContain('{{');
  });
});
