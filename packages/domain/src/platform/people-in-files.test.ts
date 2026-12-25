// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { readFullDay, splitName, toLookFor, whoIs } from './people-in-files.ts';

describe('the people in a file', () => {
  it('have a last name of one word, and a first name of the rest', () => {
    expect(splitName(' Ada May  Morgan ')).toEqual({ firstName: 'Ada May', lastName: 'Morgan' });
    expect(splitName('Prince')).toEqual({ firstName: '', lastName: 'Prince' });
    expect(splitName('')).toEqual({ firstName: '', lastName: '' });
  });

  it('have days only where the year is in full', () => {
    expect(readFullDay('12/03/1998')).toBe('1998-03-12');
    expect(readFullDay('12/03/98')).toBeNull();
    expect(readFullDay('Spring 1998')).toBeNull();
  });

  it('are found by address first, then by a name only one person has', () => {
    const byEmail = new Map([['ada@example.org', 'a']]);
    const byName = new Map([
      ['ada morgan', ['b']],
      ['sam okoro', ['c', 'd']],
    ]);
    const who = (name: string, email = '') => whoIs({ name, email }, byEmail, byName);
    expect(who('Ada Morgan', ' ADA@example.org')).toEqual({ id: 'a', by: 'email' });
    expect(who('ADA MORGAN ', 'other@example.org')).toEqual({ id: 'b', by: 'name' });
    expect(who('Sam Okoro')).toEqual({ id: null, by: 'several' });
    expect(who('Noor Haddad')).toEqual({ id: null, by: 'none' });
    expect(who('')).toEqual({ id: null, by: 'none' });
  });

  it('are looked for once each', () => {
    expect(toLookFor(['Ada ', 'ada', '', ' '])).toEqual(['ada']);
  });
});
