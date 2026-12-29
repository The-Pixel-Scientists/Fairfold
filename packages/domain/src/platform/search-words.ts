// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Words typed into a list's search box, matched against names as people
// write them. A keyboard types a straight apostrophe and a hyphen; a phone, a
// word processor and most imported data hold the curly apostrophe and the
// longer dashes. Whoever searches for "Men's Shed" means "Men’s Shed" too,
// so neither kind of mark may decide whether a name is found.

/** Every mark people type or paste for an apostrophe. */
const APOSTROPHES = /['\u2018\u2019\u201B\u02BC\u0060\u00B4\u2032]/g;

/** Every mark people type or paste for a hyphen. */
const DASHES = /[-\u2010\u2011\u2012\u2013\u2014\u2212]/g;

/** Accents and other marks that sit on a letter, once it is taken apart. */
const MARKS = /\p{M}/gu;

/** Characters nobody types to search by, which a crafted address can carry. */
const HIDDEN = /[\p{Cc}\p{Cf}]/gu;

/** Words searched for without any hidden character: the database refuses some of them. */
export const visibleWords = (words: string): string => words.replace(HIDDEN, ' ');

/**
 * Text as it is compared in code: lower case, no accents, one kind of
 * apostrophe and one of hyphen, each run of white space a single space.
 * Fold both the words searched for and the text searched in.
 */
export function searchKey(text: string): string {
  return text
    .normalize('NFKD')
    .replace(MARKS, '')
    .replace(APOSTROPHES, "'")
    .replace(DASHES, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Whether any of the texts holds the words, compared as `searchKey` folds them. */
export function holdsWords(
  words: string,
  ...texts: readonly (string | null | undefined)[]
): boolean {
  const wanted = searchKey(words);
  return (
    wanted === '' ||
    texts.some((text) => text !== null && text !== undefined && searchKey(text).includes(wanted))
  );
}

/**
 * The pattern for SQL's `ILIKE` that finds the words anywhere in a column.
 * `%`, `_` and `\` in the words stand for themselves. An apostrophe or a
 * hyphen of any kind matches any one character, so that it finds every kind:
 * the database folds case by itself, and this keeps its indexes of use.
 */
export function likeContaining(words: string): string {
  const literal = visibleWords(words).replace(/[\\%_]/g, (char) => `\\${char}`);
  return `%${literal.replace(APOSTROPHES, '_').replace(DASHES, '_')}%`;
}
