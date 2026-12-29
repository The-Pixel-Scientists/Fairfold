// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A file's rows read into volunteers, in the browser, before anything is
// sent. Someone in two roles has a row for each.

import { cellWords, readFullDay, splitName } from '@pixel-scientists/domain/platform';
import type { CsvRow } from '@pixel-scientists/domain/platform';

import type { VolunteerImportField } from '../../contracts/index.ts';

/** Which column holds each part of a volunteer, counting from 0. */
export type Columns = Readonly<Partial<Record<VolunteerImportField, number | undefined>>>;

export interface ImportRole {
  readonly id: string;
  readonly title: string;
}

export interface ReadVolunteer {
  /** Its line in the file, counting from 1, as a spreadsheet shows it. */
  readonly line: number;
  readonly name: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string;
  readonly role: ImportRole;
  readonly sinceOn: string;
  /** An earlier row is for the same person in the same role. */
  readonly repeated: boolean;
  /**
   * The line of an earlier row with this name and no email address, in
   * another role. They may be one person or two, which a file cannot say.
   */
  readonly namesake: number | null;
}

export interface UnreadVolunteer {
  readonly line: number;
  readonly why: string;
}

/** The day a row says they started, or why it does not say. */
function sinceFrom(
  text: string,
  otherwise: string,
  today: string,
): { readonly on: string } | string {
  if (text === '')
    return otherwise === '' ? 'It does not say when they started.' : { on: otherwise };
  const on = readFullDay(text);
  if (on === null) {
    return `“${text}” is not a day we can read. Write it in full, such as 31/03/2024.`;
  }
  return on > today ? 'The day they started has not come yet.' : { on };
}

export function readVolunteers(
  file: readonly CsvRow[],
  columns: Columns,
  {
    headings,
    today,
    since: sinceOtherwise,
    roleOf,
  }: {
    headings: boolean;
    today: string;
    /** The day to use where the file does not say, or empty for none. */
    since: string;
    /** The role a word in the file means, or for an empty one, the role of those it does not say. */
    roleOf: (word: string) => ImportRole | undefined;
  },
): { read: ReadVolunteer[]; unread: UnreadVolunteer[] } {
  const read: ReadVolunteer[] = [];
  const unread: UnreadVolunteer[] = [];
  /** The first line of each person, and the roles their rows are for. */
  const seen = new Map<string, { readonly line: number; readonly roles: Set<string> }>();
  file.forEach(({ row: line, cells }, index) => {
    if (headings && index === 0) return;
    const cell = (field: VolunteerImportField) => {
      const at = columns[field];
      return at === undefined ? '' : cellWords(cells[at] ?? '');
    };
    const given = { firstName: cell('firstName'), lastName: cell('lastName') };
    const name = cell('name') || `${given.firstName} ${given.lastName}`.trim();
    const email = cell('email').slice(0, 254);
    // As the page lists the file's words, so that each is found by the one chosen for it.
    const word = (cells[columns.role ?? -1] ?? '').trim();
    const role = roleOf(word);
    if (name === '' && email === '') {
      unread.push({ line, why: 'It has nobody in it.' });
      return;
    }
    if (role === undefined) {
      unread.push({
        line,
        why: word === '' ? 'It does not say which role.' : `No role is chosen for “${word}”.`,
      });
      return;
    }
    const since = sinceFrom(cell('sinceOn'), sinceOtherwise, today);
    if (typeof since === 'string') {
      unread.push({ line, why: since });
      return;
    }
    const mark = email === '' ? `name ${name.toLowerCase()}` : `email ${email.toLowerCase()}`;
    const earlier = seen.get(mark);
    const repeated = earlier?.roles.has(role.id) ?? false;
    read.push({
      line,
      name: name.slice(0, 200),
      ...(given.lastName === '' ? splitName(name) : given),
      email,
      role,
      sinceOn: since.on,
      repeated,
      namesake: email === '' && !repeated ? (earlier?.line ?? null) : null,
    });
    if (earlier === undefined) seen.set(mark, { line, roles: new Set([role.id]) });
    else earlier.roles.add(role.id);
  });
  return { read, unread };
}
