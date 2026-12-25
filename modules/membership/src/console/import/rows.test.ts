// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { readMembers } from './rows.ts';
import type { Grade } from './rows.ts';

const grade = (name: string, months: number | null): Grade => ({
  id: name,
  name,
  who: 'person',
  months,
  priceMinor: 6000,
  joiningMinor: 0,
});
const full = grade('Full', 12);
const life = grade('Life', null);

const columns = { name: 0, email: 1, grade: 2, number: 3, joinedOn: 4, startsOn: 5, endsOn: 6 };
const read = (...rows: string[][]) =>
  readMembers(
    rows.map((cells, index) => ({ row: index + 1, cells })),
    columns,
    {
      headings: false,
      today: '2026-12-25',
      gradeOf: (word) => [full, life].find(({ name }) => name.toLowerCase() === word.toLowerCase()),
    },
  );
/** What a row says of its term, or why it was not read. */
const term = (word: string, joined: string, starts: string, ends: string) => {
  const {
    read: [member],
    unread: [why],
  } = read(['Ada Morgan', 'ada@example.org', word, '', joined, starts, ends]);
  return member === undefined ? why?.why : [member.joinedOn, member.startsOn, member.endsOn];
};

describe('a file of members', () => {
  it('has each member’s name in two parts, and marks one who is there twice', () => {
    const { read: members } = read(
      ['Ada May Morgan', 'ada@example.org', 'full', 'F-1', '2020-01-01', '', '31/03/2027'],
      ['Someone Else', 'ADA@example.org', 'full', 'F-2', '2020-01-01', '', '31/03/2027'],
      ['Another Person', '', 'full', 'F-1', '2020-01-01', '', '31/03/2027'],
    );
    expect(members[0]).toMatchObject({ firstName: 'Ada May', lastName: 'Morgan', line: 1 });
    expect(members.map(({ repeated }) => repeated)).toEqual([false, true, true]);
  });

  it('works out when a term started from its last day and the grade’s length', () => {
    expect(term('Full', '2019-05-01', '', '31/03/2027')).toEqual([
      '2019-05-01',
      '2026-04-01',
      '2027-03-31',
    ]);
    // Never before they joined.
    expect(term('Full', '2026-10-01', '', '2027-03-31')).toEqual([
      '2026-10-01',
      '2026-10-01',
      '2027-03-31',
    ]);
    expect(term('Full', '', '1 Apr 2026', '2027-03-31')).toEqual([
      '2026-04-01',
      '2026-04-01',
      '2027-03-31',
    ]);
    expect(term('Life', '1998-06-12', '', '')).toEqual(['1998-06-12', '1998-06-12', null]);
  });

  it('says why a row cannot be read', () => {
    expect(term('Full', '2019-05-01', '', '')).toBe(
      'It has no last day, and Full is not for life.',
    );
    expect(term('Full', '12/03/98', '', '2027-03-31')).toMatch(/^“12\/03\/98” is not a day/);
    expect(term('Full', '', '', '2027-03-31')).toBe('It does not say when they joined.');
    expect(term('Full', '2027-01-01', '', '2027-03-31')).toMatch(/has not come yet/);
    expect(term('Full', '2020-01-01', '2019-01-01', '2027-03-31')).toMatch(/before they joined/);
    expect(term('Full', '2020-01-01', '', '2019-03-31')).toMatch(/before its term starts/);
    expect(term('Full', '2020-01-01', '', '2040-03-31')).toMatch(/ten years ahead/);
    expect(term('Associate', '2020-01-01', '', '2027-03-31')).toBe(
      'No grade is chosen for “Associate”.',
    );
    expect(term('', '2020-01-01', '', '2027-03-31')).toBe('It does not say which grade.');
    expect(read(['', '', 'Full', '', '', '', '']).unread[0]?.why).toBe('It has nobody in it.');
    expect(
      read(['Ada', '', 'Full', 'No. 7!', '2020-01-01', '', '2027-03-31']).unread[0]?.why,
    ).toMatch(/^Its member number/);
  });
});
