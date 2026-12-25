// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A file's rows read into members, in the browser, before anything is sent.

import { addDays, addMonths, readDay } from '@pixel-scientists/domain/platform';

import { memberNumberSchema } from '../../contracts/index.ts';
import type { MemberChoices, MemberImportField } from '../../contracts/index.ts';

/** Which column holds each part of a member, counting from 0. */
export type Columns = Readonly<Partial<Record<MemberImportField, number | undefined>>>;

export type Grade = MemberChoices['grades'][number];

export interface ReadMember {
  /** Its line in the file, counting from 1, as a spreadsheet shows it. */
  readonly line: number;
  readonly name: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string;
  readonly grade: Grade;
  readonly number: string | null;
  readonly joinedOn: string;
  readonly startsOn: string;
  /** Null for life. */
  readonly endsOn: string | null;
  /** An earlier row has the same email address or number, or the same name with no email address. */
  readonly repeated: boolean;
}

export interface UnreadMember {
  readonly line: number;
  readonly why: string;
}

/** The furthest ahead a term may end, as the service has it. */
const MOST_YEARS_AHEAD = 10;

/** A first and a last name from a whole one: the last word is the last name. */
function splitName(name: string): { firstName: string; lastName: string } {
  const words = name.trim().split(/\s+/);
  return { firstName: words.slice(0, -1).join(' '), lastName: words.at(-1) ?? '' };
}

/** A day with its year in full: "12/03/98" could be either century, and people joined in both. */
const dayIn = (text: string): string | null => (/\d{4}/.test(text) ? readDay(text) : null);

interface Term {
  readonly joinedOn: string;
  readonly startsOn: string;
  readonly endsOn: string | null;
}

/** The term a row says someone is in, or why it does not say. */
function termOf(
  cells: Readonly<Record<'joinedOn' | 'startsOn' | 'endsOn', string>>,
  grade: Grade,
  today: string,
): Term | string {
  const unreadable = Object.values(cells).find((text) => text !== '' && dayIn(text) === null);
  if (unreadable !== undefined) {
    return `“${unreadable}” is not a day we can read. Write it in full, such as 31/03/2027.`;
  }
  const [joined, starts, endsOn] = [cells.joinedOn, cells.startsOn, cells.endsOn].map((text) =>
    text === '' ? null : dayIn(text),
  ) as [string | null, string | null, string | null];
  if (endsOn === null && grade.months !== null) {
    return `It has no last day, and ${grade.name} is not for life.`;
  }
  const joinedOn = joined ?? starts;
  if (joinedOn === null) return 'It does not say when they joined.';
  if (joinedOn > today) return 'The day they joined has not come yet.';
  // A term nobody wrote the start of is as long as their grade's, or began when they joined.
  const worked =
    endsOn === null || grade.months === null
      ? joinedOn
      : addMonths(addDays(endsOn, 1), -grade.months);
  const startsOn = starts ?? (worked > joinedOn ? worked : joinedOn);
  if (startsOn < joinedOn) return 'Its term starts before they joined.';
  if (endsOn !== null && endsOn < startsOn) return 'Its last day is before its term starts.';
  if (endsOn !== null && endsOn > addMonths(today, 12 * MOST_YEARS_AHEAD)) {
    return 'Its last day is more than ten years ahead.';
  }
  return { joinedOn, startsOn, endsOn };
}

export function readMembers(
  file: readonly (readonly string[])[],
  columns: Columns,
  {
    headings,
    today,
    gradeOf,
  }: {
    headings: boolean;
    today: string;
    /** The grade a word in the file means, or for an empty one, the grade of those it does not say. */
    gradeOf: (word: string) => Grade | undefined;
  },
): { read: ReadMember[]; unread: UnreadMember[] } {
  const read: ReadMember[] = [];
  const unread: UnreadMember[] = [];
  const seen = new Set<string>();
  file.forEach((cells, index) => {
    if (headings && index === 0) return;
    const line = index + 1;
    const cell = (field: MemberImportField) => {
      const at = columns[field];
      return at === undefined ? '' : (cells[at] ?? '').trim();
    };
    const given = { firstName: cell('firstName'), lastName: cell('lastName') };
    const name = cell('name') || `${given.firstName} ${given.lastName}`.trim();
    const email = cell('email').slice(0, 254);
    const word = cell('grade');
    const grade = gradeOf(word);
    const number = cell('number') === '' ? null : cell('number');
    if (name === '' && email === '') {
      unread.push({ line, why: 'It has nobody in it.' });
      return;
    }
    if (grade === undefined) {
      unread.push({
        line,
        why: word === '' ? 'It does not say which grade.' : `No grade is chosen for “${word}”.`,
      });
      return;
    }
    if (number !== null && !memberNumberSchema.safeParse(number).success) {
      unread.push({
        line,
        why: 'Its member number is too long, or has more than letters, numbers, dashes and slashes.',
      });
      return;
    }
    const term = termOf(
      { joinedOn: cell('joinedOn'), startsOn: cell('startsOn'), endsOn: cell('endsOn') },
      grade,
      today,
    );
    if (typeof term === 'string') {
      unread.push({ line, why: term });
      return;
    }
    const marks = [
      email === '' ? `name ${name.toLowerCase()}` : `email ${email.toLowerCase()}`,
      ...(number === null ? [] : [`number ${number}`]),
    ];
    read.push({
      line,
      name: name.slice(0, 200),
      ...(given.lastName === '' ? splitName(name) : given),
      email,
      grade,
      number,
      ...term,
      repeated: marks.some((mark) => seen.has(mark)),
    });
    for (const mark of marks) seen.add(mark);
  });
  return { read, unread };
}
