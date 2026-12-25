// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people in a file someone brings in: their names and days as they were
// written, and which of them the shared record has already.

import { readDay } from './csv.ts';

/** A first and a last name from a whole one: the last word is the last name. */
export function splitName(name: string): { firstName: string; lastName: string } {
  const words = name.trim().split(/\s+/);
  return { firstName: words.slice(0, -1).join(' '), lastName: words.at(-1) ?? '' };
}

/**
 * A day whose year is in full. "12/03/98" could be in either century, which
 * matters for a day long ago, such as the one a person joined.
 */
export const readFullDay = (text: string): string | null =>
  /\d{4}/.test(text) ? readDay(text) : null;

const lower = (value: string): string => value.trim().toLowerCase();

/** The names or addresses to look for, each once and in lower case, with the empty left out. */
export const toLookFor = (values: readonly string[]): string[] =>
  [...new Set(values.map(lower))].filter((value) => value !== '');

/** How a row's person was found. `several` have the name, so nobody was chosen. */
export const foundBy = ['email', 'name', 'several', 'none'] as const;

export type FoundBy = (typeof foundBy)[number];

/** Who a row is, among those found by address and by name, both keyed in lower case. */
export function whoIs(
  { email, name }: { readonly email: string; readonly name: string },
  byEmail: ReadonlyMap<string, string>,
  byName: ReadonlyMap<string, readonly string[]>,
): { readonly id: string | null; readonly by: FoundBy } {
  const emailed = byEmail.get(lower(email));
  if (emailed !== undefined) return { id: emailed, by: 'email' };
  const [only, ...others] = byName.get(lower(name)) ?? [];
  if (only === undefined) return { id: null, by: 'none' };
  // Two people with one name is a choice for a person to make.
  return others.length === 0 ? { id: only, by: 'name' } : { id: null, by: 'several' };
}
