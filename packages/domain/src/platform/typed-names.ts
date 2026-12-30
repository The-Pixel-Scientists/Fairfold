// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A name one person types for another: a referee, say. A name is a name, so
// it holds no web or email address, and an email greets somebody by a name
// only when it reads as one of an ordinary length.

/** Something a mail program reads as an address: an @, a slash, "www." or a word, a dot and an ending. */
const ADDRESS = /[@/\\]|www[.。]|[^\s.。][.。]\p{L}[\p{L}\p{M}]+/iu;

/**
 * Whether text typed as a person's name holds a web or email address. "Dr.
 * Shah" and "J.R. Shah" do not; "J.Smith" does, so the message asks for a
 * space after each full stop. Characters are read in their plain form, so a
 * wide or small full stop counts as a full stop.
 */
export function holdsAddress(text: string): boolean {
  return ADDRESS.test(text.normalize('NFKC'));
}

/** The longest name an email greets somebody by. */
export const GREETED_NAME_MAX = 60;

/** What a name seldom holds: a colon, or more than one digit. */
const UNLIKE_A_NAME = /:|\p{Nd}.*\p{Nd}/su;

/** How an email opens for somebody whose name another person typed. */
export function greeting(name: string): string {
  const shown = name.trim();
  return shown === '' ||
    shown.length > GREETED_NAME_MAX ||
    holdsAddress(shown) ||
    UNLIKE_A_NAME.test(shown.normalize('NFKC'))
    ? 'Hello,'
    : `Hello ${shown},`;
}
