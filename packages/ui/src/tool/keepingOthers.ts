// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Saves a tool's settings without undoing a colleague's (ADR 0089). They are
// read as one and saved as one, whatever was changed, so a page opened before
// somebody else's save would put back everything they had just altered. When
// the API says the settings have changed, this reads them again and makes only
// this person's own changes to them. It asks them only where both changed the
// same thing.

import { ProblemError, staleProblem } from '@pixel-scientists/domain/api';

import type { OpenedAt } from './useOpened.ts';

interface Settings {
  /** Null before any are saved; left out by a server that does not say. */
  readonly updatedAt?: string | null | undefined;
}

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether two values hold the same, whatever order their fields come in. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, at) => same(item, b[at]));
  }
  if (!isFields(a) || !isFields(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => same(a[key], b[key]));
}

interface Merged {
  readonly value: unknown;
  readonly clashes: readonly string[];
}

/** What tells a line of a list from the others: its key, code or id. A new line's id is null. */
function nameOf(line: unknown): string | null | undefined {
  if (!isFields(line)) return undefined;
  const name = line['key'] ?? line['code'] ?? line['countryCode'] ?? line['id'];
  return typeof name === 'string' || name === null ? name : undefined;
}

const named = (list: readonly unknown[]): ReadonlyMap<string, unknown> =>
  new Map(
    list.flatMap((line) => {
      const name = nameOf(line);
      return typeof name === 'string' ? [[name, line] as const] : [];
    }),
  );

/** Lists whose lines have a key or an id, a line at a time. */
function mergedLines(
  base: readonly unknown[],
  mine: readonly unknown[],
  theirs: readonly unknown[],
  at: string,
): Merged {
  const [was, now] = [named(base), named(theirs)];
  const kept = named(mine);
  const clashes: string[] = [];
  const lines: unknown[] = [];
  for (const line of mine) {
    const name = nameOf(line);
    if (typeof name !== 'string') lines.push(line);
    else if (now.has(name) || !was.has(name)) {
      const one = now.has(name)
        ? merged(was.get(name), line, now.get(name), `${at}.${name}`)
        : { value: line, clashes: [] };
      lines.push(one.value);
      clashes.push(...one.clashes);
    } else if (!same(line, was.get(name))) {
      // They took out what this person changed.
      lines.push(line);
      clashes.push(`${at}.${name}`);
    }
  }
  for (const [name, line] of now) {
    if (kept.has(name)) continue;
    if (!was.has(name)) lines.push(line);
    else if (!same(line, was.get(name))) clashes.push(`${at}.${name}`);
  }
  // Their order, unless this person moved a line. What is new to them goes last.
  const stayed = [...was.keys()].filter((name) => kept.has(name));
  if (
    same(
      [...kept.keys()].filter((name) => was.has(name)),
      stayed,
    )
  ) {
    const places = new Map([...now.keys()].map((name, place) => [name, place]));
    const placeOf = (line: unknown) => places.get(nameOf(line) ?? '') ?? places.size;
    lines.sort((a, b) => placeOf(a) - placeOf(b));
  }
  return { value: lines, clashes };
}

/**
 * `mine` and `theirs`, both made from `base`, as one. A list is taken whole
 * unless its lines have a key or an id. Where both changed one thing it is
 * `mine`, and `clashes` names it.
 */
export function merged(base: unknown, mine: unknown, theirs: unknown, at = ''): Merged {
  if (same(mine, theirs) || same(base, theirs)) return { value: mine, clashes: [] };
  if (same(base, mine)) return { value: theirs, clashes: [] };
  if (Array.isArray(base) && Array.isArray(mine) && Array.isArray(theirs)) {
    const lists = [base, mine, theirs] as readonly (readonly unknown[])[];
    if (lists.every((list) => list.every((line) => nameOf(line) !== undefined))) {
      return mergedLines(base, mine, theirs, at);
    }
  }
  if (!isFields(mine) || !isFields(theirs)) return { value: mine, clashes: [at] };
  const from = isFields(base) ? base : {};
  const parts = [...new Set([...Object.keys(mine), ...Object.keys(theirs)])].map(
    (key) => [key, merged(from[key], mine[key], theirs[key], `${at}.${key}`)] as const,
  );
  return {
    value: Object.fromEntries(
      parts.filter(([, { value }]) => value !== undefined).map(([key, { value }]) => [key, value]),
    ),
    clashes: parts.flatMap(([, { clashes }]) => clashes),
  };
}

/** Tries before giving up on settings that keep changing. */
const TRIES = 3;

/**
 * Make one for each tool, beside its other loaders:
 * `const saveSettings = keepingOthers({ load, input, send })`. `input` is what
 * is sent for settings nobody has changed. Then
 * `await saveSettings(settings, { warnDays })`, where `settings` is what the
 * form was filled from. A form that stays open is filled again from what it
 * answers, and keeps that. Where a page has several forms, each keeps its own
 * copy: another form's save can bring in a change to what this one shows.
 */
export function keepingOthers<S extends Settings, I>({
  load,
  input,
  send,
}: {
  readonly load: () => Promise<S>;
  readonly input: (settings: S) => I;
  readonly send: (body: I, options: OpenedAt) => Promise<S>;
}): (opened: S, changes: Partial<I>) => Promise<S> {
  /** What each copy's owner has been told they and a colleague both changed. */
  const told = new WeakMap<S, ReadonlySet<string>>();
  return async function save(opened, changes) {
    const body: I = { ...input(opened), ...changes };
    // With none saved yet there is no time to send, so look first.
    let current = typeof opened.updatedAt === 'string' ? opened : await load();
    for (let tries = 1; ; tries += 1) {
      const { value, clashes } = merged(input(opened), body, input(current));
      if (clashes.some((clash) => told.get(opened)?.has(clash) !== true)) {
        told.set(opened, new Set(clashes));
        const { status, detail, type } = staleProblem;
        throw new ProblemError(status, detail, { type });
      }
      try {
        const { updatedAt } = current;
        return await send(value as I, typeof updatedAt === 'string' ? { openedAt: updatedAt } : {});
      } catch (error) {
        const stale = error instanceof ProblemError && error.type === staleProblem.type;
        if (!stale || tries === TRIES) throw error;
        current = await load();
      }
    }
  };
}
