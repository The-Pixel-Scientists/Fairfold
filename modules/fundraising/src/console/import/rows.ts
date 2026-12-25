// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A file's rows read into gifts, in the browser, before anything is sent.

import { readDay } from '@pixel-scientists/domain/platform';

import { readAmount, REFERENCE_PATTERN } from '../../contracts/index.ts';
import type { ImportField } from '../../contracts/index.ts';

/** Which column holds each part of a gift, counting from 0. */
export type Columns = Readonly<Partial<Record<ImportField, number | undefined>>>;

export interface ReadRow {
  /** Its line in the file, counting from 1, as a spreadsheet shows it. */
  readonly line: number;
  readonly receivedOn: string;
  readonly amountMinor: number;
  readonly reference: string | null;
  readonly note: string;
  readonly name: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string;
  /** An earlier row of the same file is the same gift. */
  readonly repeated: boolean;
}

export interface UnreadRow {
  readonly line: number;
  readonly why: string;
}

const NOTE = 500;

/** A first and a last name from a whole one: the last word is the last name. */
export function splitName(name: string): { firstName: string; lastName: string } {
  const words = name.trim().split(/\s+/);
  return { firstName: words.slice(0, -1).join(' '), lastName: words.at(-1) ?? '' };
}

export function readRows(
  file: readonly (readonly string[])[],
  columns: Columns,
  { headings, digits, today }: { headings: boolean; digits: number; today: string },
): { read: ReadRow[]; unread: UnreadRow[] } {
  const read: ReadRow[] = [];
  const unread: UnreadRow[] = [];
  const seen = new Set<string>();
  file.forEach((cells, index) => {
    if (headings && index === 0) return;
    const line = index + 1;
    const cell = (field: ImportField) => {
      const at = columns[field];
      return at === undefined ? '' : (cells[at] ?? '').trim();
    };
    const receivedOn = readDay(cell('receivedOn'));
    const amountMinor = readAmount(cell('amount'), digits);
    const reference = cell('reference') === '' ? null : cell('reference');
    if (receivedOn === null) {
      unread.push({ line, why: `“${cell('receivedOn')}” is not a day we can read.` });
    } else if (receivedOn > today) {
      unread.push({ line, why: 'Its day has not come yet.' });
    } else if (amountMinor === null || amountMinor === 0) {
      unread.push({ line, why: `“${cell('amount')}” is not an amount of money that came in.` });
    } else if (reference !== null && !REFERENCE_PATTERN.test(reference)) {
      unread.push({ line, why: 'Its reference is too long, or has something odd in it.' });
    } else {
      const given = { firstName: cell('firstName'), lastName: cell('lastName') };
      const whole = cell('name') || `${given.firstName} ${given.lastName}`.trim();
      const parts = given.lastName === '' ? splitName(whole) : given;
      const same = JSON.stringify([reference, receivedOn, amountMinor]);
      read.push({
        line,
        receivedOn,
        amountMinor,
        reference,
        note: cell('note').slice(0, NOTE),
        name: whole.slice(0, 200),
        ...parts,
        email: cell('email').slice(0, 254),
        repeated: reference !== null && seen.has(same),
      });
      seen.add(same);
    }
  });
  return { read, unread };
}

/** The words a gift keeps where the file named somebody and the gift will not. */
export const noteNaming = ({ note, name }: Pick<ReadRow, 'note' | 'name'>): string =>
  (name === '' ? note : [note, `The file named ${name}.`].filter(Boolean).join(' ')).slice(0, NOTE);
