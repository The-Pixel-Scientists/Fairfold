// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError, staleProblem } from '@pixel-scientists/domain/api';
import { describe, expect, it } from 'vitest';

import { keepingOthers, merged } from './keepingOthers.ts';

const NINE = '2026-12-24T09:00:00.000Z';

interface Input {
  readonly words: { readonly stages: readonly string[]; readonly reasons: readonly string[] };
  readonly warnDays: number;
}
interface Settings extends Input {
  readonly updatedAt: string | null;
}

const shipped: Input = { words: { stages: ['New'], reasons: ['Cost'] }, warnDays: 30 };

/** An API that keeps one organisation's settings, and refuses a stale save as the real one does. */
function api(updatedAt: string | null = NINE) {
  let kept: Settings = { ...shipped, updatedAt };
  let saves = 0;
  const keep = (input: Input): Settings => {
    saves += 1;
    kept = { ...input, updatedAt: new Date(Date.parse(NINE) + saves * 1000).toISOString() };
    return kept;
  };
  const save = keepingOthers<Settings, Input>({
    load: () => Promise.resolve(kept),
    input: ({ words, warnDays }) => ({ words, warnDays }),
    send: (body, { openedAt }) =>
      openedAt === undefined || openedAt === kept.updatedAt
        ? Promise.resolve(keep(body))
        : Promise.reject(new ProblemError(409, staleProblem.detail, { type: staleProblem.type })),
  });
  return { opened: kept, theirs: keep, save, kept: () => kept };
}

describe('keepingOthers', () => {
  it('keeps what a colleague changed since the page was opened', async () => {
    const { opened, theirs, save } = api();
    theirs({ ...shipped, words: { ...shipped.words, reasons: ['Cost', 'Time'] } });
    const saved = await save(opened, {
      warnDays: 14,
      words: { ...shipped.words, stages: ['New', 'Done'] },
    });
    expect(saved).toMatchObject({
      warnDays: 14,
      words: { stages: ['New', 'Done'], reasons: ['Cost', 'Time'] },
    });
  });

  it('asks where both changed the same list, then replaces that list alone', async () => {
    const { opened, theirs, save, kept } = api();
    theirs({ words: { ...shipped.words, stages: ['Theirs'] }, warnDays: 7 });
    const mine = { ...shipped, words: { ...shipped.words, stages: ['Mine'] } };
    await expect(save(opened, mine)).rejects.toThrow(staleProblem.detail);
    expect(kept().words.stages).toEqual(['Theirs']);
    await expect(save(opened, mine)).resolves.toMatchObject({
      words: { stages: ['Mine'] },
      warnDays: 7,
    });
  });

  it('asks again about something else they both changed', async () => {
    const { opened, theirs, save } = api();
    theirs({ ...shipped, warnDays: 7 });
    const mine = { ...shipped, warnDays: 14 };
    await expect(save(opened, mine)).rejects.toThrow(staleProblem.detail);
    theirs({ words: { ...shipped.words, reasons: [] }, warnDays: 7 });
    const both = { words: { ...shipped.words, reasons: ['Mine'] }, warnDays: 14 };
    await expect(save(opened, both)).rejects.toThrow(staleProblem.detail);
    await expect(save(opened, both)).resolves.toMatchObject(both);
  });

  it('looks first where the page was opened before anyone had saved any', async () => {
    const { opened, theirs, save } = api(null);
    theirs({ ...shipped, warnDays: 7 });
    const saved = await save(opened, { ...shipped, words: { ...shipped.words, stages: ['Mine'] } });
    expect(saved).toMatchObject({ words: { stages: ['Mine'] }, warnDays: 7 });
  });

  it('passes on any other failure', async () => {
    const save = keepingOthers<Settings, Input>({
      load: () => Promise.reject(new Error('Not asked for.')),
      input: (settings) => settings,
      send: () => Promise.reject(new Error('No connection.')),
    });
    await expect(save({ ...shipped, updatedAt: NINE }, shipped)).rejects.toThrow('No connection.');
  });
});

describe('merged', () => {
  it('sees no clash where both made the same change, in fields of any order', () => {
    expect(merged({ a: 1 }, { a: { x: 1, y: 2 } }, { a: { y: 2, x: 1 } })).toEqual({
      value: { a: { x: 1, y: 2 } },
      clashes: [],
    });
  });

  it('takes a field one of them added, and one of them took out', () => {
    expect(merged({ a: 1, b: 2 }, { a: 1 }, { a: 1, b: 2, c: 3 })).toEqual({
      value: { a: 1, c: 3 },
      clashes: [],
    });
  });

  const line = (key: string, label = key) => ({ key, label });
  const [a, b, c] = [line('a'), line('b'), line('c')];

  it('takes lists whose lines have keys a line at a time', () => {
    const mine = [a, line('b', 'Mine'), line('mine')];
    const theirs = [line('theirs'), line('a', 'Theirs'), b, c];
    expect(merged([a, b, c], mine, theirs)).toEqual({
      value: [line('theirs'), line('a', 'Theirs'), line('b', 'Mine'), line('mine')],
      clashes: [],
    });
  });

  it('names the line where both changed it, or one took it out', () => {
    expect(merged([a, b], [line('a', 'Mine'), b], [line('a', 'Theirs'), b]).clashes).toEqual([
      '.a.label',
    ]);
    expect(merged([a, b], [line('a', 'Mine'), b], [b]).clashes).toEqual(['.a']);
    expect(merged([a, b], [b], [line('a', 'Theirs'), b])).toEqual({ value: [b], clashes: ['.a'] });
  });

  it('keeps an order this person changed, and new lines that have no id yet', () => {
    expect(merged([a, b], [b, a], [a, b, c]).value).toEqual([b, a, c]);
    const added = { id: null, name: 'New' };
    const [one, two] = [{ id: '1' }, { id: '2' }];
    expect(merged([one], [one, added], [one, two]).value).toEqual([one, two, added]);
  });
});
