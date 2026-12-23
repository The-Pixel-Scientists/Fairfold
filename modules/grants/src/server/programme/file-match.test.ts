// SPDX-License-Identifier: AGPL-3.0-or-later

import type { CustomField } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import type { FlowFile } from '../../contracts/index.ts';
import { fieldFits, freeName, matchFlow, quoted } from './file-match.ts';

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

describe('a flow whose path tests something this organisation lacks', () => {
  const stages = ['Intake', 'Panel', 'Decision'].map((name) => ({ id: `s_${name}`, name }));
  const path = (from: string | null, to: string, change = {}): FlowFile['paths'][number] => ({
    from,
    to,
    label: '',
    when: [],
    signOff: 'never',
    signOffWhen: [],
    ...change,
  });
  const lost = {
    when: [{ source: 'grant_field' as const, ref: 'theme', test: 'is' as const, value: 'play' }],
    signOff: 'always' as const,
  };
  const matched = (paths: FlowFile['paths'], open = false) =>
    matchFlow(
      { open, arrival: [], paths, actions: [], layout: [] },
      { stages, questions: new Map() },
      { labels: new Map(), teams: new Map(), fields: [], readers: new Set() },
    );
  const drawn = ({ flow }: ReturnType<typeof matched>) =>
    flow.paths.map(({ from, to }) => [from, to]);

  it('no longer lets staff make a move that has no path', () => {
    const result = matched([path('Panel', 'Decision', lost), path('Intake', 'Panel')], true);
    expect(result.flow.open).toBe(false);
    expect(drawn(result)).toEqual([['s_Intake', 's_Panel']]);
    expect(result.leftOut).toEqual([
      'the path from “Panel” to “Decision”, which tests something you do not have',
      'moves that have no path, which it allowed, so that none skips what a path left out asks for',
    ]);
  });

  it('loses the wider path that the move would go by instead, and no other', () => {
    const result = matched([
      path('Panel', 'Decision', lost),
      path(null, 'Decision'),
      path('Intake', 'Decision'),
      path(null, 'Intake'),
    ]);
    expect(drawn(result)).toEqual([
      ['s_Intake', 's_Decision'],
      ['any', 's_Intake'],
    ]);
    expect(result.leftOut).toContain(
      'the path from any stage to “Decision”, which would let a move skip what a path left out asks for',
    );
  });

  it('is as open as it was when every path fits', () => {
    const result = matched([path('Panel', 'Decision', { signOff: 'always' })], true);
    expect(result.flow.open).toBe(true);
    expect(result.leftOut).toEqual([]);
  });
});
