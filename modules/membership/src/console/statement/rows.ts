// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A bank statement read into the payments that came in, in the browser,
// before anything is sent. Money going out is counted and goes no further.

import { readAmount, readDay } from '@pixel-scientists/domain/platform';
import type { Currency } from '@pixel-scientists/domain/platform';

import { guessStatementColumns } from '../../contracts/index.ts';
import type { StatementField } from '../../contracts/index.ts';

/** The rows of the file that are not blank, each with its number as a spreadsheet shows it. */
export type StatementRows = readonly { readonly row: number; readonly cells: readonly string[] }[];

/** Which column holds each part of a payment, counting from 0. */
export type Columns = Readonly<Partial<Record<StatementField, number | undefined>>>;

export interface ReadPayment {
  /** Its row in the file, as a spreadsheet numbers it. */
  readonly line: number;
  readonly paidOn: string;
  readonly amountMinor: number;
  readonly words: string;
}

export interface UnreadPayment {
  readonly line: number;
  readonly why: string;
}

/** Some banks put the account and the dates it covers above the headings. */
const PREAMBLE = 20;
const WORDS = 300;

/** The row that names the columns, counting from 0: the first with a day and an amount. */
export function headingRow(rows: StatementRows): number {
  const at = rows.slice(0, PREAMBLE).findIndex(({ cells }) => {
    const guess = guessStatementColumns(cells);
    return guess.paidOn !== undefined && guess.amount !== undefined;
  });
  return Math.max(0, at);
}

/** Nothing, nought, a minus sign, brackets or "DR": how banks write money that did not come in. */
const notIn = (amount: string) =>
  amount === '' ||
  /^[^\d]*[-\u2212(]|[-\u2212]$|\bDR$/i.test(amount) ||
  /^[^\p{L}1-9]*$/u.test(amount);

export function readStatement(
  rows: StatementRows,
  columns: Columns,
  {
    headings,
    today,
    currency,
  }: {
    headings: boolean;
    today: string;
    currency: Currency;
  },
): { read: ReadPayment[]; unread: UnreadPayment[]; out: number } {
  const read: ReadPayment[] = [];
  const unread: UnreadPayment[] = [];
  let out = 0;
  rows.forEach(({ row: line, cells }, index) => {
    if (headings && index === 0) return;
    const cell = (field: StatementField) => {
      const at = columns[field];
      return at === undefined ? '' : (cells[at] ?? '').trim();
    };
    const amount = cell('amount');
    if (notIn(amount)) {
      out += 1;
      return;
    }
    const amountMinor = readAmount(amount.replace(/^\+|\s*\bCR$/gi, ''), currency);
    const paidOn = readDay(cell('paidOn'));
    if (amountMinor === null) {
      unread.push({ line, why: `“${amount}” is not an amount we can read.` });
    } else if (paidOn === null) {
      unread.push({ line, why: `“${cell('paidOn')}” is not a day we can read.` });
    } else if (paidOn > today) {
      unread.push({ line, why: 'Its day is in the future.' });
    } else {
      const words = [cell('words'), cell('more')]
        .join(' ')
        .replaceAll(/[\p{C}\p{Z}]+/gu, ' ')
        .trim()
        .slice(0, WORDS);
      read.push({ line, paidOn, amountMinor, words });
    }
  });
  return { read, unread, out };
}
