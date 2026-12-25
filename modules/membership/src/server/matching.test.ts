// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { payerIndex, shareOut, takeOut } from './matching.ts';

const person = (id: string, name: string, number: string | null = null) =>
  ({ id, kind: 'person', name, number }) as const;

describe('who a line on a statement is from', () => {
  const who = payerIndex([
    person('ada', 'Ada Morgan', 'HCF-0012'),
    person('alan', 'Alan Morgan', 'HCF-0013'),
    person('zoe', 'Zoë van der Berg', '2041'),
    person('one', 'Cher', null),
    { id: 'mill', kind: 'organisation', name: 'The Mill Lane Community Trust Ltd', number: null },
    { id: 'arc', kind: 'organisation', name: 'Arc', number: null },
  ]);
  const ids = (line: string) => who(line).map(({ id, by }) => `${id} ${by}`);

  it('takes a member number however it is spaced, over any name', () => {
    expect(ids('ALAN MORGAN HCF 0012')).toEqual(['ada number']);
    expect(ids('FPI hcf0013 SUBS')).toEqual(['alan number']);
    expect(ids('HCF-00123')).toEqual([]);
  });

  it('knows a person by their last name with a first name or an initial', () => {
    expect(ids('MORGAN ADA')).toEqual(['ada name']);
    expect(ids('MR A MORGAN')).toEqual(['ada name', 'alan name']);
    expect(ids('Z V D BERG')).toEqual(['zoe name']);
    expect(ids('B MORGAN')).toEqual([]);
    expect(ids('MORGAN')).toEqual([]);
    expect(ids('CHER')).toEqual([]);
  });

  it('knows an organisation by as much of its name as a bank keeps', () => {
    expect(ids('MILL LANE COMMUNITY TR')).toEqual(['mill name']);
    expect(ids('MILL LANE GARAGE')).toEqual([]);
    expect(ids('MARCH SEARCH')).toEqual([]);
  });

  it('says when a number is too short to go by alone', () => {
    expect(who('CARD 2041')).toEqual([{ id: 'zoe', by: 'number', weak: true }]);
  });
});

describe('what a payment goes towards', () => {
  const owed = [
    { id: 'joining', left: 1_000 },
    { id: 'year', left: 4_000 },
  ];

  it('pays the amount it matches, and otherwise the longest due first', () => {
    expect(shareOut(owed, 4_000)).toEqual([{ id: 'year', amount: 4_000 }]);
    expect(shareOut(owed, 5_000)).toEqual([
      { id: 'joining', amount: 1_000 },
      { id: 'year', amount: 4_000 },
    ]);
    expect(shareOut(owed, 1_500)).toEqual([
      { id: 'joining', amount: 1_000 },
      { id: 'year', amount: 500 },
    ]);
  });

  it('leaves more than there is to pay for a person to look at', () => {
    expect(shareOut(owed, 5_001)).toBeNull();
    expect(shareOut([], 100)).toBeNull();
  });
});

describe('which amounts recorded already make up one payment', () => {
  it('takes one that matches, or the ones it was shared between, and each only once', () => {
    const amounts = [4_000, 6_000, 2_000];
    expect(takeOut(amounts, 6_000)).toBe(true);
    expect(amounts).toEqual([4_000, 2_000]);
    expect(takeOut(amounts, 6_000)).toBe(true);
    expect(amounts).toEqual([]);
    expect(takeOut(amounts, 6_000)).toBe(false);
  });

  it('takes nothing when they do not come to it', () => {
    const amounts = [4_000, 2_000];
    expect(takeOut(amounts, 5_000)).toBe(false);
    expect(amounts).toEqual([4_000, 2_000]);
  });
});
