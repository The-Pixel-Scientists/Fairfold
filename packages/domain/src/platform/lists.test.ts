// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  csvCell,
  csvDay,
  csvMoment,
  csvText,
  listDownloadSchema,
  recordedFilter,
} from './lists.ts';

describe('csvCell', () => {
  it.each([
    ['a negative number', -12.5, '-12.5'],
    ['a negative whole number', -3, '-3'],
    ['minus zero', -0, '0'],
    ['a refund in pounds and pence', '-12.50', '-12.50'],
    ['an overspend with no pence', '-500', '-500'],
    ['a large negative amount', '-1234567.89', '-1234567.89'],
  ])('writes %s plain, so a spreadsheet adds it up', (_name, cell, expected) => {
    expect(csvCell(cell)).toBe(expected);
  });

  it.each([
    ['a sum', '-2+3', "'-2+3"],
    ['a command', '-2+3+cmd|x!A0', "'-2+3+cmd|x!A0"],
    ['a minus sign alone', '-', "'-"],
    ['a number with an exponent', '-1e5', "'-1e5"],
    ['a number with two points', '-1.2.3', "'-1.2.3"],
    ['a number with a space first', ' -12.50', "' -12.50"],
    ['a number with a line after it', '-12.50\n=1+1', `"'-12.50\n=1+1"`],
    ['a number with a currency sign', '-£12.50', "'-£12.50"],
    ['a number with a full-width minus sign', '－12.50', "'－12.50"],
    ['a phone number', '+447700900123', "'+447700900123"],
    ['a number that is not one', Number.NEGATIVE_INFINITY, "'-Infinity"],
    ['an equals sign', '=1+1', "'=1+1"],
    ['an at sign', '@SUM(A1)', "'@SUM(A1)"],
    ['a tab', '\t=1+1', "'\t=1+1"],
    ['a carriage return', '\r=1+1', `"'\r=1+1"`],
  ])('still writes %s as text', (_name, cell, expected) => {
    expect(csvCell(cell)).toBe(expected);
  });
});

describe('csvText', () => {
  it('keeps negative amounts as numbers beside text that is made safe', () => {
    expect(
      csvText(
        ['Fund', 'Free'],
        [
          ['General', '1000.00'],
          ['-Winter appeal', '-500.00'],
          ['=Hardship', -250],
        ],
      ),
    ).toBe("\uFEFFFund,Free\r\nGeneral,1000.00\r\n'-Winter appeal,-500.00\r\n'=Hardship,-250\r\n");
  });
});

describe('csvDay', () => {
  it.each([
    [
      'just after midnight in a British summer',
      '2026-06-01T23:30:00.000Z',
      'Europe/London',
      '2026-06-02',
    ],
    ['late evening in a British winter', '2026-12-01T23:30:00.000Z', 'Europe/London', '2026-12-01'],
    ['the morning in Auckland', '2026-06-01T21:00:00Z', 'Pacific/Auckland', '2026-06-02'],
    ['the evening in Los Angeles', '2026-06-02T03:00:00Z', 'America/Los_Angeles', '2026-06-01'],
  ])('gives the day where the organisation is: %s', (_name, moment, timeZone, expected) => {
    expect(csvDay(moment, timeZone)).toBe(expected);
  });

  it('takes a date as well as text, and gives nothing for a moment it cannot read', () => {
    expect(csvDay(new Date('2026-06-01T23:30:00Z'), 'Europe/London')).toBe('2026-06-02');
    expect(csvDay('soon', 'Europe/London')).toBe('');
  });
});

describe('csvMoment', () => {
  it.each([
    ['a British summer', '2026-06-01T23:30:00.000Z', 'Europe/London', '2026-06-02 00:30'],
    ['a British winter', '2026-12-01T23:30:45.000Z', 'Europe/London', '2026-12-01 23:30'],
    ['the hour the clocks go forward', '2026-03-29T01:15:00Z', 'Europe/London', '2026-03-29 02:15'],
    ['midnight', '2026-12-01T00:00:00Z', 'Europe/London', '2026-12-01 00:00'],
    ['Auckland', '2026-06-01T21:05:00Z', 'Pacific/Auckland', '2026-06-02 09:05'],
  ])('gives the date and time where the organisation is: %s', (_name, moment, zone, expected) => {
    expect(csvMoment(moment, zone)).toBe(expected);
  });

  it('still gives a date and time for a zone it does not know, and nothing for a moment it cannot read', () => {
    expect(csvMoment('2026-06-01T23:30:00Z', 'Mars/Olympus')).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
    );
    expect(csvMoment('', 'Europe/London')).toBe('');
  });
});

describe('recordedFilter', () => {
  it.each([
    ['a status', 'status', 'in_progress', 'status=in_progress'],
    [
      'a record',
      'programme',
      '00000000-0000-4000-8000-000000000001',
      'programme=00000000-0000-4000-8000-000000000001',
    ],
    ['a year', 'year', '2026', 'year=2026'],
    ['a group’s name', 'group', 'Board of trustees', 'group=one'],
    ['a topic with an accent', 'topic', 'Café', 'topic=one'],
    ['words with an apostrophe', 'on', 'Children’s work', 'on=one'],
    ['very long words', 'outcome', 'a'.repeat(81), 'outcome=one'],
  ])('records %s so that the download is taken', (_name, key, value, expected) => {
    const filter = recordedFilter(key, value);
    expect(filter).toBe(expected);
    expect(
      listDownloadSchema.safeParse({ list: 'things', rows: 1, filters: [filter], searched: false })
        .success,
    ).toBe(true);
  });
});
