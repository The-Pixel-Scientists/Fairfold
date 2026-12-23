// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { generator, organisationsOf } from '../../volume.ts';
import { ARCHIVE_ROUNDS, archiveRounds, tidied } from './archive.ts';

describe('the demo archive', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  const rounds = archiveRounds(now);

  it('runs twenty rounds a quarter apart, the last closing months before the seed', () => {
    expect(rounds).toHaveLength(ARCHIVE_ROUNDS);
    expect(rounds[0]?.title).toBe('Autumn 2021');
    expect(rounds.at(-1)?.title).toBe('Summer 2026');
    expect(rounds.at(-1)?.opensAt.toISOString()).toBe('2026-06-01T09:00:00.000Z');
    expect(rounds.map((round) => round.title)).toContain('Winter 2025');
    for (const [index, round] of rounds.entries()) {
      expect(round.closesAt > round.opensAt).toBe(true);
      const next = rounds[index + 1];
      if (next !== undefined) expect(next.opensAt > round.closesAt).toBe(true);
    }
    expect((rounds.at(-1)?.closesAt.getTime() ?? 0) < now.getTime() - 90 * 86_400_000).toBe(true);
  });

  it('makes the same rounds on every run', () => {
    expect(archiveRounds(now)).toEqual(rounds);
    const total = rounds.reduce((sum, round) => sum + round.applications, 0);
    expect(total).toBeGreaterThan(2_400);
    expect(total).toBeLessThan(3_300);
  });

  it('has no organisation typed in lower case, and still has its near-duplicates', () => {
    const made = organisationsOf(generator(1));
    const lower = made.filter(({ name }) => name === name.toLowerCase());
    expect(lower.length).toBeGreaterThan(0);
    const shown = tidied(made);
    expect(shown).toHaveLength(made.length);
    expect(shown.filter(({ name }) => name === name.toLowerCase())).toEqual([]);
    expect(shown.filter(({ name }) => name.startsWith('The ')).length).toBeGreaterThanOrEqual(
      lower.length,
    );
  });
});
