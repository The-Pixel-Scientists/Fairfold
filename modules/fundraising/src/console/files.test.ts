// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a page reads from a file, writes to one, and puts in a letter.

import { setFormats } from '@pixel-scientists/domain/platform';
import { describe, expect, it, vi } from 'vitest';

import { shippedFundraisingSettings, type ToThank } from '../contracts/index.ts';
import { scheduleFiles } from './claims/schedule-csv.ts';
import { giftsCsv, supportersCsv } from './lists-csv.ts';
import { noteNaming, readRows } from './import/rows.ts';
import { givenIn, writeLetter } from './thanks/letter.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('the rows of a file', () => {
  const read = (rows: string[][], headings = false, currency = 'GBP') =>
    readRows(
      rows.map((cells, index) => ({ row: index + 1, cells })),
      { receivedOn: 0, amount: 1, name: 2, reference: 3, email: 4 },
      { headings, currency, digits: 2, today: '2026-12-22' },
    );

  it('are never taken for the file’s own currency where the amount says another', () => {
    const amounts = ['€50.00', 'EUR 50.00', '$50', '50.00 XAG', '£50.00', 'GBP 50.00', '50.00'];
    const rows = amounts.map((amount) => ['1/12/2026', amount]);
    const pounds = read(rows);
    expect(pounds.unread).toEqual([
      { line: 1, why: 'It is in EUR, not GBP.' },
      { line: 2, why: 'It is in EUR, not GBP.' },
      { line: 3, why: 'It is in USD, not GBP.' },
      { line: 4, why: 'It is in XAG, not GBP.' },
    ]);
    expect(pounds.read.map(({ amountMinor }) => amountMinor)).toEqual([5_000, 5_000, 5_000]);
    expect(read(rows, false, 'EUR').read.map(({ line }) => line)).toEqual([1, 2, 7]);
  });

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

  it('are read where a cell is wrapped over two lines or holds marks nobody can see', () => {
    const { read: gifts, unread } = read([
      ['1/12/2026', '5', 'Ada\u200B Lovelace\u200E', 'GP-2', 'ada@example.org\u00A0'],
      ['1/12/2026', '', 'No amount'],
      ['', '5', 'No day'],
    ]);
    expect(gifts).toMatchObject([{ name: 'Ada Lovelace', email: 'ada@example.org' }]);
    expect(unread).toEqual([
      { line: 2, why: 'It has no amount.' },
      { line: 3, why: 'It does not say which day it came in.' },
    ]);
  });

  it('name the row of an amount larger than a gift can be', () => {
    const { read: gifts, unread } = read([
      ['1/12/2026', '1,000,000,000.00', 'Just fits'],
      ['1/12/2026', '1,000,000,000.01', 'Too large'],
      ['1/12/2026', '9999999999', 'Far too large'],
    ]);
    expect(gifts).toMatchObject([{ amountMinor: 100_000_000_000 }]);
    expect(unread).toEqual([
      { line: 2, why: '“1,000,000,000.01” is more than one gift can be recorded as.' },
      { line: 3, why: '“9999999999” is more than one gift can be recorded as.' },
    ]);
  });

  it('keep the name the file gave where the gift will not', () => {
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
  const schedule = (count: number, layout?: 'gift' | 'donor') =>
    scheduleFiles(
      {
        number: 7,
        charityName: 'Northfield',
        firstGiftOn: '2026-05-06',
        totalMinor: 0,
        adjustmentMinor: 0,
        lines: Array.from({ length: count }, () => line),
      },
      layout,
    );

  it('are named apart where the lines are one for each donor', () => {
    expect(schedule(1, 'gift').map(({ name }) => name)).toEqual(['gift-aid-claim-7.csv']);
    expect(schedule(1, 'donor').map(({ name }) => name)).toEqual(['gift-aid-claim-7-by-donor.csv']);
    expect(schedule(1001, 'donor').map(({ name }) => name)).toEqual([
      'gift-aid-claim-7-by-donor-part-1.csv',
      'gift-aid-claim-7-by-donor-part-2.csv',
    ]);
  });

  it('hold 1,000 lines each at most', () => {
    expect(schedule(1000).map(({ name }) => name)).toEqual(['gift-aid-claim-7.csv']);
    const files = schedule(1001);
    expect(files.map(({ name }) => name)).toEqual([
      'gift-aid-claim-7-part-1.csv',
      'gift-aid-claim-7-part-2.csv',
    ]);
    expect(files.map(({ text }) => text.trimEnd().split(/\r?\n/).length)).toEqual([1001, 2]);
    expect(files.map(({ lines, totalMinor }) => [lines, totalMinor])).toEqual([
      [1000, 1_005_000],
      [1, 1_005],
    ]);
  });

  it('have HMRC’s columns, and nothing a spreadsheet would run', () => {
    const [headings = '', first = ''] = schedule(1)[0]?.text.split(/\r?\n/) ?? [];
    expect(headings).toContain('Title,First name,Last name,House name or number,Postcode');
    expect(first).toMatch(/,Morgan,4,NF6 7RS,,,06\/05\/26,10\.05$/);
    expect(first).not.toMatch(/,=Ada/);
  });
});

describe('the lists as a spreadsheet', () => {
  const base = {
    id: id(1),
    donor: null,
    estate: null,
    receivedOn: '2026-12-10',
    amountMinor: 5_005,
    currency: 'GBP' as const,
    method: { key: 'transfer', label: 'Bank transfer' },
    reference: null,
    campaign: null,
    fund: null,
    aid: 'none' as const,
    thanked: null,
    voidReason: null,
  };
  const page = { total: 2, page: 1, pageSize: 25 };

  it('have a gift’s day, donor and amount in a form a sum can be made of', () => {
    const { heading, rows } = giftsCsv({
      ...page,
      gifts: [
        { ...base, estate: { id: id(2), name: 'Estate of a synthetic person' } },
        { ...base, voidReason: 'refunded' },
      ],
      totals: [],
    });
    expect(rows.map((row) => row.length)).toEqual([heading.length, heading.length]);
    expect(rows[0]?.slice(0, 4)).toEqual([
      '2026-12-10',
      'Estate of a synthetic person',
      '50.05',
      'GBP',
    ]);
    expect(rows[1]?.at(-1)).toBe('Paid back to the donor');
  });

  it('say nothing of a declaration an organisation cannot make', () => {
    const { rows } = supportersCsv({
      ...page,
      supporters: [
        {
          supporter: { id: id(3), name: 'The Marram Trust', kind: 'organisation' },
          gifts: 1,
          givenMinor: 5_000,
          thisYearMinor: 0,
          lastGiftOn: '2026-12-10',
          regular: false,
          declared: false,
          mayEmail: null,
        },
      ],
      currency: 'GBP',
      givenMinor: 5_000,
    });
    expect(rows[0]?.slice(-3)).toEqual(['No', '', '']);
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

  it("follows the organisation's formats, whatever the person writing it chose", () => {
    const [template] = shippedFundraisingSettings.letters;
    if (template === undefined) throw new Error('No letter ships.');
    vi.stubGlobal('document', {});
    setFormats({ funder: 'en-US', member: 'en-GB' });
    const { body } = writeLetter(template, donor, 'Northfield Foundation');
    setFormats({ funder: null, member: null });
    vi.unstubAllGlobals();
    expect(body).toContain('on December 1, 2026, Warm Winter');
  });
});
