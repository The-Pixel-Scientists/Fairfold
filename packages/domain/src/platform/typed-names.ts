// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A name one person types for another: a referee, say. A name is a name, so
// it holds no web or email address, and an email greets somebody by a name
// only when it is one of an ordinary length.

/** Something a mail program reads as an address: an @, a slash, "www." or a word, a dot and an ending. */
const ADDRESS = /[@/\\]|www[.。．｡]|[^\s.。．｡][.。．｡]\p{L}{2,}/iu;

/** Whether text typed as a person's name holds a web or email address. "Dr. Shah" and "J.R. Shah" do not. */
export function holdsAddress(text: string): boolean {
  return ADDRESS.test(text);
}

/** The longest name an email greets somebody by. */
export const GREETED_NAME_MAX = 60;

/** How an email opens for somebody whose name another person typed. */
export function greeting(name: string): string {
  const shown = name.trim();
  return shown === '' || shown.length > GREETED_NAME_MAX || holdsAddress(shown)
    ? 'Hello,'
    : `Hello ${shown},`;
}
