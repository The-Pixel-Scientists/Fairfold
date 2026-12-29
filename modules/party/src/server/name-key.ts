// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A name as a file's rows are matched to the shared record. A keyboard types
// a straight apostrophe and a hyphen; a phone, a word processor and most
// exported data hold the curly apostrophe and the longer dashes. "O’Brien" in
// a file is the "O'Brien" on record, so neither kind of mark, nor capitals,
// nor spacing may decide whether a name is found. The database folds a name
// the same way, in `nameKeyOf`, so the two must change together.

import type { Expression, ExpressionBuilder } from '@pixel-scientists/db';

/** Every mark people type or paste for an apostrophe, then every one for a hyphen. */
const APOSTROPHES = '\u2018\u2019\u201B\u02BC\u0060\u00B4\u2032';
const DASHES = '\u2010\u2011\u2012\u2013\u2014\u2212';
const PLAIN = "'".repeat(APOSTROPHES.length) + '-'.repeat(DASHES.length);

/** Spaces of the kinds a spreadsheet leaves in a name, the non-breaking one included. */
const SPACES = '[ \\t\\r\\n\u00A0]+';

const marks = new Map(Array.from(APOSTROPHES + DASHES, (mark, at) => [mark, PLAIN.charAt(at)]));

/** A name as it is compared: lower case, one kind of apostrophe and of hyphen, single spaces. */
export const nameKey = (name: string): string =>
  Array.from(
    name.toLowerCase().replace(new RegExp(SPACES, 'g'), ' ').trim(),
    (letter) => marks.get(letter) ?? letter,
  ).join('');

/** The same folding, done by the database on a column or an expression. */
export const nameKeyOf = <DB, TB extends keyof DB>(
  eb: ExpressionBuilder<DB, TB>,
  name: Expression<string | null>,
) =>
  eb.fn<string>('translate', [
    eb.fn<string>('btrim', [
      eb.fn<string>('regexp_replace', [
        eb.fn<string>('lower', [name]),
        eb.val(SPACES),
        eb.val(' '),
        eb.val('g'),
      ]),
    ]),
    eb.val(APOSTROPHES + DASHES),
    eb.val(PLAIN),
  ]);

/** The names to look for by their key, each with the ways it was asked for, in lower case. */
export function namesWanted(names: readonly string[]): Map<string, Set<string>> {
  const wanted = new Map<string, Set<string>>();
  for (const name of names) {
    const key = nameKey(name);
    if (key === '') continue;
    wanted.set(key, (wanted.get(key) ?? new Set()).add(name.trim().toLowerCase()));
  }
  return wanted;
}

/** Who was found, under each name as it was asked for. */
export function namesFound<Found extends string>(
  wanted: ReadonlyMap<string, ReadonlySet<string>>,
  rows: readonly { readonly id: Found; readonly name: string }[],
): Map<string, Found[]> {
  const byKey = new Map<string, Found[]>();
  for (const { id, name } of rows) byKey.set(name, [...(byKey.get(name) ?? []), id]);
  const found = new Map<string, Found[]>();
  for (const [key, asked] of wanted) {
    const ids = byKey.get(key);
    if (ids !== undefined) for (const name of asked) found.set(name, ids);
  }
  return found;
}
