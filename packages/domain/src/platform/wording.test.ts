// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { modules } from './modules.ts';
import { roles, type Role } from './roles.ts';
import {
  capitalised,
  MAX_WORD_LENGTH,
  readDefaultStages,
  readWording,
  wordFor,
  wordingCatalogue,
  wordingEntries,
  wordingGroups,
  wordingKeys,
  wordingOf,
  wordingSettingsSchema,
  wordSchema,
} from './wording.ts';

describe('the wording catalogue', () => {
  it('has a word for every role, with the role’s own label as its default', () => {
    for (const role of Object.keys(roles) as Role[]) {
      expect(wordingCatalogue[`role.${role}`].default).toBe(roles[role].label);
    }
  });

  it('keeps every key in a group, in the shape the database checks, with a default that passes', () => {
    for (const key of wordingKeys) {
      expect(key).toMatch(/^[a-z][a-z0-9_]{0,39}(\.[a-z][a-z0-9_]{0,39}){1,3}$/);
      expect(Object.keys(wordingGroups)).toContain(wordingCatalogue[key].group);
      expect(wordSchema.parse(wordingCatalogue[key].default)).toBe(wordingCatalogue[key].default);
    }
  });

  it('names no group as its tool, whose section it sits in on the wording page', () => {
    for (const { tool, title } of Object.values(wordingGroups)) {
      expect(title).not.toBe(modules[tool].label);
    }
  });
});

describe('a word', () => {
  it('is trimmed, and is one line with something to read', () => {
    expect(wordSchema.parse('  Grants officer ')).toBe('Grants officer');
    for (const bad of ['', '   ', '-', 'two\nlines', 'hid​den', 'x'.repeat(MAX_WORD_LENGTH + 1)]) {
      expect(wordSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('wording settings', () => {
  const settings = (words: unknown, defaultStages: unknown = []) =>
    wordingSettingsSchema.safeParse({ words, defaultStages });

  it('take words for known keys once each, and stage names once each whatever their case', () => {
    expect(
      settings([{ key: 'role.programme_manager', text: 'Grants officer' }], ['Sift', 'Panel'])
        .success,
    ).toBe(true);
    expect(settings([{ key: 'role.wizard', text: 'Wizard' }]).success).toBe(false);
    expect(
      settings([
        { key: 'role.reviewer', text: 'Assessor' },
        { key: 'role.reviewer', text: 'Panel member' },
      ]).success,
    ).toBe(false);
    expect(settings([], ['Sift', 'sift']).success).toBe(false);
    expect(
      settings(
        [],
        Array.from({ length: 11 }, (_, index) => `Stage ${String(index)}`),
      ).success,
    ).toBe(false);
  });
});

describe('a word that is the address of a page', () => {
  const key = 'regulator.complaints';
  const save = (text: string) =>
    wordingSettingsSchema.safeParse({ words: [{ key, text }], defaultStages: [] });

  it('is a whole https address, so that a page can link to it', () => {
    expect(save('https://regulator.example.org/complain').success).toBe(true);
    for (const text of [
      'javascript:alert(1)',
      'http://regulator.example.org',
      'regulator.example.org',
      'Their website',
      'https://',
    ]) {
      expect(save(text).error?.issues[0]?.path, text).toEqual(['words', 0, 'text']);
      expect(readWording({ [key]: text })).toEqual({});
    }
  });
});

describe('reading stored wording', () => {
  it('keeps words for keys the catalogue has and drops everything else', () => {
    const stored = {
      'role.reviewer': 'Assessor',
      'role.retired_key': 'Gone',
      'status.awarded': 7,
      'outcome.declined': 'two\nlines',
    };
    expect(readWording(stored)).toEqual({ 'role.reviewer': 'Assessor' });
    for (const bad of [null, 'text', ['role.reviewer'], 3]) expect(readWording(bad)).toEqual({});
  });

  it('gives the tenant’s word, or the default where it has none', () => {
    const wording = readWording({ 'role.reviewer': 'Assessor' });
    expect(wordFor(wording, 'role.reviewer')).toBe('Assessor');
    expect(wordFor(wording, 'status.awarded')).toBe('Awarded');
    expect(wordFor(undefined, 'outcome.accepted')).toBe('Accepted');
  });

  it('lists words in catalogue order and reads the list back', () => {
    const wording = { 'status.awarded': 'Funded', 'role.reviewer': 'Assessor' } as const;
    const entries = wordingEntries(wording);
    expect(entries).toEqual([
      { key: 'role.reviewer', text: 'Assessor' },
      { key: 'status.awarded', text: 'Funded' },
    ]);
    expect(wordingOf(entries)).toEqual(wording);
    expect(wordingOf(undefined)).toEqual({});
  });

  it('reads default stages, or none from anything that is not a list of names', () => {
    expect(readDefaultStages(['Sift', 'Panel'])).toEqual(['Sift', 'Panel']);
    for (const bad of [null, {}, ['Sift', ''], ['Sift', 4]])
      expect(readDefaultStages(bad)).toEqual([]);
  });
});

describe('capitalised()', () => {
  it('raises the first letter only', () => {
    expect(capitalised('charity or group')).toBe('Charity or group');
    expect(capitalised('')).toBe('');
  });
});
