// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  holdsWords,
  likeContaining,
  searchKey,
  searchPattern,
  visibleWords,
} from './search-words.ts';

describe('searchKey', () => {
  it('makes a typed apostrophe and a curly one the same', () => {
    expect(searchKey("Men's Shed")).toBe(searchKey('Men\u2019s Shed'));
    expect(searchKey('O\u2018Neill')).toBe("o'neill");
    expect(searchKey('O\u02BCNeill')).toBe("o'neill");
  });

  it('makes every dash a hyphen', () => {
    expect(searchKey('Stockton\u2013on\u2014Tees')).toBe('stockton-on-tees');
    expect(searchKey('Stockton\u2011on\u2212Tees')).toBe('stockton-on-tees');
  });

  it('drops accents and case', () => {
    expect(searchKey('Hollinsea Repair Café')).toBe('hollinsea repair cafe');
    expect(searchKey('ZOË Müller')).toBe('zoe muller');
  });

  it('makes each run of white space one space and trims the ends', () => {
    expect(searchKey('  Men\u00A0s \t Shed\n')).toBe('men s shed');
  });
});

describe('holdsWords', () => {
  it('finds a name whichever apostrophe it was typed with', () => {
    expect(holdsWords("men's shed", 'Hollinsea Men\u2019s Shed')).toBe(true);
    expect(holdsWords('Men\u2019s', "Hollinsea Men's Shed")).toBe(true);
  });

  it('finds a name with an accent from words without one', () => {
    expect(holdsWords('repair cafe', null, 'Hollinsea Repair Café')).toBe(true);
  });

  it('looks in every text it is given, and passes over one that is missing', () => {
    expect(holdsWords('back-104', undefined, null, 'BACK\u2013104')).toBe(true);
    expect(holdsWords('shed', null, undefined)).toBe(false);
    expect(holdsWords('shed', 'Hollinsea Lunch Club')).toBe(false);
  });

  it('finds everything when no words are given', () => {
    expect(holdsWords('', 'anything')).toBe(true);
    expect(holdsWords('   ')).toBe(true);
  });
});

describe('likeContaining', () => {
  it('lets an apostrophe of any kind match any one character', () => {
    expect(likeContaining("Men's Shed")).toBe('%Men_s Shed%');
    expect(likeContaining('Men\u2019s Shed')).toBe('%Men_s Shed%');
  });

  it('lets a dash of any kind match any one character', () => {
    expect(likeContaining('on-Tees')).toBe('%on_Tees%');
    expect(likeContaining('on\u2013Tees')).toBe('%on_Tees%');
  });

  it('leaves out characters nobody types, which the database would refuse', () => {
    expect(likeContaining('Lunch\u0000 Club\u200b')).toBe('%Lunch  Club %');
    expect(visibleWords('\u0000')).toBe(' ');
  });

  it('keeps the wildcards somebody typed as the characters they are', () => {
    expect(likeContaining('100%_a\\b')).toBe('%100\\%\\_a\\\\b%');
  });
});

describe('searchPattern', () => {
  /** Whether the words are found, by JavaScript's reading of the same pattern. The database's is tested in Party. */
  const finds = (words: string, text: string) =>
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- the words are this file's own, and searchPattern escapes them
    new RegExp(searchPattern(words), 'i').test(text);

  it('finds a name with an accent from words without one, and the other way round', () => {
    expect(finds('repair cafe', 'Hollinsea Repair Café')).toBe(true);
    expect(finds('Café', 'HOLLINSEA CAFE')).toBe(true);
    expect(finds('zoe', 'Zoe\u0308 Bell')).toBe(true);
    expect(finds('Ellada', 'Ελλάδα')).toBe(false);
    expect(finds('Ελλαδα', 'Ελλάδα')).toBe(true);
  });

  it('finds every kind of apostrophe, dash and space', () => {
    expect(finds("men's shed", 'Men\u2019s\u00A0 Shed')).toBe(true);
    expect(finds('Stockton\u2013on', 'Stockton-on-Tees')).toBe(true);
    expect(finds('mens', 'Men\u2019s')).toBe(false);
  });

  it('reads nothing somebody typed as a pattern', () => {
    for (const typed of [
      '.',
      '.*',
      '100%',
      'a_b',
      'a\\b',
      '[a]',
      '(x',
      'x|y',
      '^a$',
      '{2}',
      '&#~@!"/',
    ]) {
      expect(finds(typed, `before ${typed} after`), typed).toBe(true);
      expect(finds(typed, 'zzz'), typed).toBe(false);
    }
    expect(finds('Lunch\u0000Club', 'Lunch Club')).toBe(true);
  });

  it('finds letters of scripts it folds nothing in', () => {
    for (const word of ['がっこう', 'हिन्दी', '한국', 'عربي', '½'])
      expect(finds(word, word), word).toBe(true);
  });
});
