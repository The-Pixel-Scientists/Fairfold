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
 * The pattern for SQL's `LIKE` that finds the words anywhere in a column.
 * `%`, `_` and `\` in the words stand for themselves. An apostrophe or a
 * hyphen of any kind matches any one character, so that it finds every kind.
 * It tells "cafe" from "café": use it only beside `searchPattern`, where a
 * table is too large to give every row to that, as Atlas's open data is, and
 * `searchPattern` alone everywhere else.
 */
export function likeContaining(words: string): string {
  const literal = visibleWords(words).replace(/[\\%_]/g, (char) => `\\${char}`);
  return `%${literal.replace(APOSTROPHES, '_').replace(DASHES, '_')}%`;
}

/** The marks that sit on a letter and are stored after it where text was saved taken apart. */
const LOOSE_MARKS = '\u0300-\u036f';

/** The letters with a form that carries an accent: Latin, Greek and Cyrillic. */
const ACCENTED: readonly (readonly [number, number])[] = [
  [0x00c0, 0x024f],
  [0x0370, 0x052f],
  [0x1e00, 0x1fff],
];

/** The letter under a letter's accents, in lower case, or null for what is not one letter. */
function plainLetter(letter: string): string | null {
  const plain = letter.normalize('NFKD').replace(MARKS, '').toLowerCase();
  return /^\p{L}$/u.test(plain) ? plain : null;
}

let forms: ReadonlyMap<string, string> | undefined;

/** Every lower-case letter that is the key with an accent, worked out once. */
function accentedForms(): ReadonlyMap<string, string> {
  if (forms !== undefined) return forms;
  const found = new Map<string, string>();
  for (const [first, last] of ACCENTED) {
    for (let code = first; code <= last; code += 1) {
      const letter = String.fromCodePoint(code);
      if (letter !== letter.toLowerCase()) continue;
      const plain = plainLetter(letter);
      if (plain !== null && plain !== letter) found.set(plain, (found.get(plain) ?? '') + letter);
    }
  }
  forms = found;
  return found;
}

/**
 * The pattern for SQL's `~*` that finds the words anywhere in a column, as
 * `searchKey` compares them in code: "cafe" finds "Café" and "Café" finds
 * "Cafe", "O'Brien" finds "O’Brien", and one space finds any run of them. The
 * database folds case by itself. Every other character stands for itself, so
 * nothing typed is read as a pattern.
 */
export function searchPattern(words: string): string {
  let pattern = '';
  for (const letter of visibleWords(words).normalize('NFC').replace(/\s+/g, ' ')) {
    if (letter === ' ') pattern += '[\\s\u00a0]+';
    else if (letter.search(APOSTROPHES) === 0)
      pattern += "['\u2018\u2019\u201B\u02BC\u0060\u00B4\u2032]";
    else if (letter.search(DASHES) === 0) pattern += '[-\u2010\u2011\u2012\u2013\u2014\u2212]';
    else if (letter >= '\u0300' && letter <= '\u036f') continue;
    else {
      const plain = plainLetter(letter);
      const others = plain === null ? undefined : accentedForms().get(plain);
      if (plain === null || others === undefined) {
        pattern += /[\x21-\x7e]/.test(letter) && /\W|_/.test(letter) ? `\\${letter}` : letter;
      } else pattern += `[${plain}${others}][${LOOSE_MARKS}]*`;
    }
  }
  return pattern;
}
