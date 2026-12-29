// SPDX-License-Identifier: AGPL-3.0-or-later
//
// No request carries the null character, in any text of its body, query or
// path. The database keeps every other character and refuses that one, so
// a search for it, or a note with one pasted in from a broken file, came
// back as "something went wrong on our side". It is refused here, at the
// field that holds it, before any route runs.

const NUL = '\u0000';
/** Enough to say what is wrong; the rest of a long list adds nothing. */
const MOST = 20;

function read(value: unknown, path: readonly string[], found: (readonly string[])[]): void {
  if (found.length >= MOST) return;
  if (typeof value === 'string') {
    if (value.includes(NUL)) found.push(path);
    return;
  }
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      read(item, [...path, String(index)], found);
    });
    return;
  }
  for (const [name, inner] of Object.entries(value)) {
    // A name is text too, where a schema lets the caller choose it. It is not said back.
    if (name.includes(NUL)) found.push(path);
    else read(inner, [...path, name], found);
  }
}

/** Where `value` holds text the database cannot keep: the path to each, twenty at most. */
export function unkeepableText(value: unknown): (readonly string[])[] {
  const found: (readonly string[])[] = [];
  read(value, [], found);
  return found.slice(0, MOST);
}
