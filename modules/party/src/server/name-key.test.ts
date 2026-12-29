// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { nameKey, namesFound, namesWanted } from './name-key.ts';

describe('a name as a file is matched to the record', () => {
  it('is the same whichever apostrophe, dash, capitals or spacing it was written with', () => {
    expect(nameKey('  Siobhán  O’Brien ')).toBe("siobhan o'brien");
    expect(nameKey("SIOBHÁN O'BRIEN")).toBe("siobhan o'brien");
    expect(nameKey('St Mary’s Church')).toBe(nameKey("st mary's\u00A0church"));
    expect(nameKey('Sure Start – Northside')).toBe(nameKey('Sure Start - Northside'));
    expect(nameKey('Anne‐Marie')).toBe('anne-marie');
  });

  it('is the same with or without its accents', () => {
    expect(nameKey('José Núñez')).toBe('jose nunez');
    expect(nameKey('Zoë Ångström')).toBe(nameKey('ZOE ANGSTROM'));
    expect(nameKey('Cafe\u0301 Zoe\u0308')).toBe('cafe zoe');
    // The acute accent some keyboards give for an apostrophe stays an apostrophe.
    expect(nameKey('O´Brien')).toBe("o'brien");
    // Letters that are letters of their own, not a letter with a mark, are kept.
    expect(nameKey('Søren Łukasz')).toBe('søren łukasz');
  });

  it('answers under each way a name was asked for', () => {
    const wanted = namesWanted(['Jo O’Brien', "JO O'BRIEN ", '', 'Sam Lee']);
    expect([...wanted.keys()]).toEqual(["jo o'brien", 'sam lee']);
    expect(namesFound(wanted, [{ id: 'a', name: "jo o'brien" }])).toEqual(
      new Map([
        ['jo o’brien', ['a']],
        ["jo o'brien", ['a']],
      ]),
    );
  });
});
