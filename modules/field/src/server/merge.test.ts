// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { FieldDefinition } from '../contracts/index.ts';
import { answers, digest, digests, merge } from './merge.ts';

const sha256 = (text: string) => createHash('sha256').update(text).digest('base64url');
const PACKET = '00000000-0000-4000-8000-000000000001';

const field = (change: Partial<FieldDefinition> & Pick<FieldDefinition, 'id' | 'kind'>) => ({
  label: change.id,
  help: '',
  required: false,
  maxLength: 20,
  options: [],
  ...change,
});

const fields = [
  field({ id: 'findings', kind: 'paragraphs' }),
  field({ id: 'day', kind: 'date' }),
  field({ id: 'actions', kind: 'additions' }),
];
const base = digests(sha256, PACKET, { findings: 'Quiet', day: '2026-12-01' });

describe('merge', () => {
  const run = (now: Record<string, string>, sent: Record<string, string | string[]>) =>
    merge({ sha256, packetId: PACKET, fields, base, now, sent });

  it("applies the phone's answer when nobody else touched it", () => {
    expect(run({ findings: 'Quiet', day: '2026-12-02' }, { findings: 'Busy' })).toEqual({
      clean: { findings: 'Busy' },
      additions: {},
      clashed: [],
    });
  });

  it('holds an answer that changed on both sides, and only when they differ', () => {
    expect(run({ findings: 'Closed', day: '2026-12-01' }, { findings: 'Busy' }).clashed).toEqual([
      'findings',
    ]);
    expect(run({ findings: 'Busy', day: '2026-12-01' }, { findings: 'Busy' })).toEqual({
      clean: {},
      additions: {},
      clashed: [],
    });
  });

  it('adds lines whatever else happened, and leaves out an empty list', () => {
    expect(run({ findings: 'Closed' }, { findings: 'Busy', actions: ['Ring'] })).toEqual({
      clean: {},
      additions: { actions: ['Ring'] },
      clashed: ['findings'],
    });
    expect(run({}, { actions: [] }).additions).toEqual({});
  });

  it('holds an answer to a question that was not there when it was taken out', () => {
    const more = [...fields, field({ id: 'new', kind: 'line' })];
    expect(
      merge({ sha256, packetId: PACKET, fields: more, base, now: { new: '' }, sent: { new: 'x' } })
        .clashed,
    ).toEqual(['new']);
  });
});

describe('digest', () => {
  it('differs by packet and by question, so two copies cannot be matched up', () => {
    const one = digest(sha256, PACKET, 'a', 'Yes');
    expect(one).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(digest(sha256, '00000000-0000-4000-8000-000000000002', 'a', 'Yes')).not.toBe(one);
    expect(digest(sha256, PACKET, 'b', 'Yes')).not.toBe(one);
  });
});

describe('answers', () => {
  it.each([
    [field({ id: 'a', kind: 'date' }), '2026-02-28', true],
    [field({ id: 'a', kind: 'date' }), '2026-02-30', false],
    [field({ id: 'a', kind: 'date' }), '', true],
    [field({ id: 'a', kind: 'date', required: true }), '', false],
    [field({ id: 'a', kind: 'line' }), 'one\ntwo', false],
    [field({ id: 'a', kind: 'paragraphs' }), 'one\ntwo', true],
    [field({ id: 'a', kind: 'paragraphs' }), 'x'.repeat(21), false],
    [field({ id: 'a', kind: 'choice', options: [{ value: 'y', label: 'Y' }] }), 'y', true],
    [field({ id: 'a', kind: 'choice', options: [{ value: 'y', label: 'Y' }] }), 'n', false],
    [field({ id: 'a', kind: 'additions' }), ['one'], true],
    [field({ id: 'a', kind: 'additions' }), 'one', false],
    [field({ id: 'a', kind: 'photos' }), 'one', false],
  ])('%o takes %o: %o', (definition, value, expected) => {
    expect(answers(definition, value)).toBe(expected);
  });
});
