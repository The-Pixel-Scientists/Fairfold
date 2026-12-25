// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { peopleIn } from '../../contracts/index.ts';
import { readVolunteers } from './rows.ts';

const garden = { id: 'garden', title: 'Garden helper' };
const driver = { id: 'driver', title: 'Driver' };

const read = (rows: string[][], since = '') =>
  readVolunteers(
    rows.map((cells, index) => ({ row: index + 1, cells })),
    { name: 0, email: 1, role: 2, sinceOn: 3 },
    {
      headings: false,
      today: '2026-12-25',
      since,
      roleOf: (word) =>
        [garden, driver].find(({ title }) => title.toLowerCase() === word.toLowerCase()),
    },
  );

describe('a file of volunteers', () => {
  it('has a row for each role someone is in, and marks the same one twice', () => {
    const { read: rows } = read([
      ['Ada May Morgan', 'ada@example.org', 'garden helper', '01/05/2019'],
      ['Ada Morgan', 'ADA@example.org', 'Driver', '2021-06-01'],
      ['Ada Morgan', 'ada@example.org', 'Driver', '2022-06-01'],
    ]);
    expect(rows[0]).toMatchObject({
      line: 1,
      firstName: 'Ada May',
      lastName: 'Morgan',
      role: garden,
      sinceOn: '2019-05-01',
    });
    expect(rows.map(({ repeated }) => repeated)).toEqual([false, false, true]);
    expect(rows.map(({ namesake }) => namesake)).toEqual([null, null, null]);
  });

  it('says where one name with no address is in two roles, as it may be two people', () => {
    const { read: rows } = read([
      ['Sam Okoro', '', 'Driver', '2021-06-01'],
      ['sam okoro', '', 'Garden helper', '2021-06-01'],
      ['Sam Okoro', '', 'Driver', '2021-06-01'],
    ]);
    expect(rows.map(({ repeated, namesake }) => [repeated, namesake])).toEqual([
      [false, null],
      [false, 1],
      [true, null],
    ]);
  });

  it('uses the day given for everyone only where the file does not say', () => {
    const { read: rows } = read(
      [
        ['Ada Morgan', '', 'Driver', ''],
        ['Noor Haddad', '', 'Driver', '1 Jun 2021'],
      ],
      '2020-01-01',
    );
    expect(rows.map(({ sinceOn }) => sinceOn)).toEqual(['2020-01-01', '2021-06-01']);
  });

  it('says why a row cannot be read', () => {
    const why = (...cells: string[]) => read([cells]).unread[0]?.why;
    expect(why('', '', 'Driver', '2021-06-01')).toBe('It has nobody in it.');
    expect(why('Ada', '', '', '2021-06-01')).toBe('It does not say which role.');
    expect(why('Ada', '', 'Cook', '2021-06-01')).toBe('No role is chosen for “Cook”.');
    expect(why('Ada', '', 'Driver', '')).toBe('It does not say when they started.');
    expect(why('Ada', '', 'Driver', '12/03/98')).toMatch(/^“12\/03\/98” is not a day/);
    expect(why('Ada', '', 'Driver', '2027-01-01')).toMatch(/has not come yet/);
  });
});

describe('counting the people in a file', () => {
  const row = (change: object) => ({
    personId: null,
    newPerson: null,
    roleId: 'r',
    sinceOn: '2021-06-01',
    ...change,
  });
  const newPerson = (email: string) => ({ firstName: 'Ada', lastName: 'Morgan', email });

  it('counts someone in two roles once, and two with no address as two', () => {
    expect(peopleIn([row({ personId: 'a' }), row({ personId: 'a' })])).toBe(1);
    expect(
      peopleIn([
        row({ newPerson: newPerson('ada@example.org') }),
        row({ newPerson: newPerson('ADA@example.org') }),
        row({ newPerson: newPerson('') }),
        row({ newPerson: newPerson('') }),
      ]),
    ).toBe(3);
  });
});
