// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the lines of a list saved as a whole said before and after (#1071): a
// grant's payments, its budget and a round's own tasks. Each column's values
// are a list, one for each line that changed, in the same order in every
// column, with null for a line that was not there. A column on which every
// line says what it did is left out, unless it says which line it is.

import type { AuditChanges } from '@pixel-scientists/db';

/** Words as app.earlier_value takes them, which holds 256 KiB of each. */
export const earlierWords = (text: string): string => text.slice(0, 80_000);

/** The most values a list in the audit log holds. */
export const AUDIT_LIST = 20;

interface LineChange<T> {
  readonly before: T | undefined;
  readonly after: T | undefined;
}

type Value = string | number | boolean | null;

/** Each line of either list once, matched by its key, in the order it had, then the new ones. */
function paired<T>(
  before: readonly T[],
  after: readonly T[],
  keyOf: (line: T) => string,
): LineChange<T>[] {
  const now = new Map(after.map((line) => [keyOf(line), line]));
  const had = new Set(before.map(keyOf));
  return [
    ...before.map((line) => ({ before: line, after: now.get(keyOf(line)) })),
    ...after
      .filter((line) => !had.has(keyOf(line)))
      .map((line) => ({ before: undefined, after: line })),
  ];
}

/**
 * The changes of each audit event a save needs, as a list there holds twenty
 * and an event so many bytes: at least one, with how many lines there were
 * and are.
 */
export function changedLines<T>({
  before,
  after,
  keyOf,
  count,
  names,
  columns,
  size = AUDIT_LIST,
}: {
  readonly before: readonly T[];
  readonly after: readonly T[];
  readonly keyOf: (line: T) => string;
  /** The column whose before and after are how many lines there were. */
  readonly count: string;
  /** The columns that say which line it is, kept whether or not they changed. */
  readonly names: Readonly<Record<string, (line: T) => Value>>;
  readonly columns: Readonly<Record<string, (line: T) => Value>>;
  readonly size?: number;
}): AuditChanges[] {
  const all = { ...names, ...columns };
  const said = (line: T | undefined, read: (line: T) => Value): Value =>
    line === undefined ? null : read(line);
  const changed = paired(before, after, keyOf).filter((line) =>
    Object.values(all).some((read) => said(line.before, read) !== said(line.after, read)),
  );
  const events: AuditChanges[] = [];
  for (let from = 0; from === 0 || from < changed.length; from += size) {
    const lines = changed.slice(from, from + size);
    const changes: Record<string, { before: Value | Value[]; after: Value | Value[] }> = {
      [count]: { before: before.length, after: after.length },
    };
    for (const [column, read] of Object.entries(all)) {
      const was = lines.map((line) => said(line.before, read));
      const is = lines.map((line) => said(line.after, read));
      if (lines.length > 0 && (Object.hasOwn(names, column) || was.some((v, i) => v !== is[i]))) {
        changes[column] = { before: was, after: is };
      }
    }
    events.push(changes);
  }
  return events;
}
