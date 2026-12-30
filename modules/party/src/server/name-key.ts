// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A name as a file's rows are matched to the shared record. A keyboard types
// a straight apostrophe and a hyphen; a phone, a word processor and most
// exported data hold the curly apostrophe and the longer dashes. "O’Brien" in
// a file is the "O'Brien" on record, so neither kind of mark, nor capitals,
// nor spacing, nor an accent ("José" for "Jose") may decide whether a name is
// found. The database folds a name the same way, in `nameKeyOf`, so the two
// must change together.

import type { Expression, ExpressionBuilder } from '@pixel-scientists/db';

/** Every mark people type or paste for an apostrophe, then every one for a hyphen. */
const APOSTROPHES = '\u2018\u2019\u201B\u02BC\u0060\u00B4\u2032';
const DASHES = '\u2010\u2011\u2012\u2013\u2014\u2212';
const PLAIN = "'".repeat(APOSTROPHES.length) + '-'.repeat(DASHES.length);

/** Spaces of the kinds a spreadsheet leaves in a name, the non-breaking one included. */
const SPACES = '[ \\t\\r\\n\u00A0]+';

/**
 * The accents and other marks that sit on a letter, once Unicode has taken
 * the letter apart (NFKD): "José" is the "Jose" on record, and "Zoë" is
 * "Zoe". The blocks of combining marks, by their first and last code point.
 */
const ACCENT_BLOCKS: readonly (readonly [number, number])[] = [
  [0x0300, 0x036f],
  [0x1ab0, 0x1aff],
  [0x1dc0, 0x1dff],
  [0x20d0, 0x20ff],
  [0xfe20, 0xfe2f],
];

const isAccent = (letter: string): boolean => {
  const code = letter.codePointAt(0) ?? 0;
  return ACCENT_BLOCKS.some(([first, last]) => code >= first && code <= last);
};

/** The same blocks as the database's regular expressions write them: [\u0300-\u036f…]. */
const ACCENTS = `[${ACCENT_BLOCKS.map((block) => block.map((code) => `\\u${code.toString(16).padStart(4, '0')}`).join('-')).join('')}]`;

const marks = new Map(Array.from(APOSTROPHES + DASHES, (mark, at) => [mark, PLAIN.charAt(at)]));

/**
 * A name as it is compared: one kind of apostrophe and of hyphen, no accents,
 * lower case, single spaces. The marks are settled first, since taking a
 * letter apart would turn an acute accent typed for an apostrophe into a space.
 */
export const nameKey = (name: string): string =>
  Array.from(
    Array.from(name, (letter) => marks.get(letter) ?? letter)
      .join('')
      .normalize('NFKD'),
  )
    .filter((letter) => !isAccent(letter))
    .join('')
    .toLowerCase()
    .replace(new RegExp(SPACES, 'g'), ' ')
    .trim();

/** The same folding, done by the database on a column or an expression, in the same order. */
export const nameKeyOf = <DB, TB extends keyof DB>(
  eb: ExpressionBuilder<DB, TB>,
  name: Expression<string | null>,
) =>
  eb.fn<string>('btrim', [
    eb.fn<string>('regexp_replace', [
      eb.fn<string>('lower', [
        eb.fn<string>('regexp_replace', [
          // The database's own Unicode normalisation: no extension is needed for it.
          eb.fn<string>('pg_catalog.normalize', [
            eb.fn<string>('translate', [name, eb.val(APOSTROPHES + DASHES), eb.val(PLAIN)]),
            eb.val('NFKD'),
          ]),
          eb.val(ACCENTS),
          eb.val(''),
          eb.val('g'),
        ]),
      ]),
      eb.val(SPACES),
      eb.val(' '),
      eb.val('g'),
    ]),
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
