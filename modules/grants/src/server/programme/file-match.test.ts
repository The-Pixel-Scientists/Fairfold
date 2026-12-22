// SPDX-License-Identifier: AGPL-3.0-or-later

import type { CustomField } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { fieldFits, freeName, quoted } from './file-match.ts';

const field = (change: Partial<CustomField> = {}): CustomField => ({
  key: 'theme',
  label: 'Theme',
  help: '',
  type: 'choice',
  records: ['grant'],
  classification: 'internal',
  options: [{ key: 'play', label: 'Play' }],
  ...change,
});

describe('a name nobody has taken', () => {
  it('is the same one, then has the programme after it, then a number', () => {
    const taken = new Set(['to check']);
    expect(freeName('Late ones', 'Play', taken, 80)).toBe('Late ones');
    expect(freeName('To check', 'Play', taken, 80)).toBe('To check (Play)');
    expect(freeName('To Check', 'Play', taken, 80)).toBe('To Check 2');
    expect(freeName('To check', 'Play', taken, 80)).toBe('To check 3');
  });

  it('never grows past the most a name can be', () => {
    const long = 'x'.repeat(80);
    const name = freeName(long, 'A programme with a long title of its own', new Set([long]), 80);
    expect(name).toHaveLength(80);
    expect(name.endsWith('(A programme with a long title of its own)')).toBe(true);
  });
});

describe('a field that can stand for one in a file', () => {
  it('has the same type, every record and every choice, and may have more', () => {
    const own = field({
      label: 'Subject',
      records: ['grant', 'organisation'],
      options: [
        { key: 'arts', label: 'Arts' },
        { key: 'play', label: 'Playing' },
      ],
    });
    expect(fieldFits(own, field())).toBe(true);
    expect(fieldFits(field(), own)).toBe(false);
    expect(fieldFits(field({ type: 'text', options: [] }), field())).toBe(false);
    expect(fieldFits(field({ records: ['organisation'] }), field())).toBe(false);
  });
});

describe('names in a sentence', () => {
  it('are quoted, each once', () => {
    expect(quoted(['A'])).toBe('“A”');
    expect(quoted(['A', 'B', 'A', 'C'])).toBe('“A”, “B” and “C”');
  });
});
