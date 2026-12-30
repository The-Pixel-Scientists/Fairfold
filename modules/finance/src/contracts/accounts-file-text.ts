// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Writes journals out as the layout says (ADR 0088). The server writes the
// file with it, and the page where the layout is set shows a made-up one
// with it, so the two cannot differ. Nothing here reads anything.
//
// A field is quoted where it holds the separator, a quote or a line break.
// Words that a spreadsheet would run as a formula are led by an apostrophe,
// as in every other export; an amount written here is left a number.

import { currencyOf, minorDigitsOf } from '@pixel-scientists/domain/platform';

import {
  fileColumns,
  type FileColumn,
  type FileDates,
  type FileLayout,
} from './accounts-layout.ts';

export interface JournalLine {
  readonly accountCode: string;
  readonly accountName: string;
  /** Below nothing is a credit. */
  readonly amountMinor: number;
  /** What this line alone is for, such as the fee on a payout. Else the journal's own detail. */
  readonly about?: string;
  readonly options: readonly {
    readonly categoryId: string;
    readonly category: string;
    readonly code: string;
    readonly name: string;
  }[];
}

export interface Journal {
  readonly number: string;
  readonly dated: string;
  readonly dueOn: string | null;
  /** What it is, in words, such as "Payment". */
  readonly what: string;
  readonly detail: string;
  readonly payee: string;
  readonly payeeReference: string;
  /** The reference its payment has at the bank, or nothing. */
  readonly bankReference: string;
  readonly currency: string;
  readonly lines: readonly JournalLine[];
}

function day(value: string, dates: FileDates): string {
  const [year = '', month = '', date = ''] = value.split('-');
  if (dates === 'iso') return value;
  return dates === 'uk' ? `${date}/${month}/${year}` : `${month}/${date}/${year}`;
}

function amount(minor: number, currency: string): string {
  const digits = minorDigitsOf(currencyOf(currency));
  const text = String(Math.abs(minor)).padStart(digits + 1, '0');
  const sign = minor < 0 ? '-' : '';
  if (digits === 0) return `${sign}${text}`;
  return `${sign}${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

function cell(
  journal: Journal,
  line: JournalLine,
  at: number,
  column: FileColumn,
  layout: FileLayout,
): string {
  const { amountMinor } = line;
  const option = () => line.options.find((each) => each.categoryId === column.categoryId);
  const description = (detail: string) =>
    [journal.what, journal.payee, detail].filter((words) => words !== '').join(', ');
  switch (column.holds) {
    case 'number':
      return journal.number;
    case 'date':
      return day(journal.dated, layout.dates);
    case 'due_on':
      return journal.dueOn === null ? '' : day(journal.dueOn, layout.dates);
    case 'what':
      return journal.what;
    case 'detail':
      return journal.detail;
    case 'payee':
      return journal.payee;
    case 'bank_reference':
      return journal.bankReference;
    case 'payee_reference':
      return journal.payeeReference;
    case 'description':
      // Written once, it is about the whole journal.
      return description(column.first ? journal.detail : (line.about ?? journal.detail));
    case 'numbered':
      return `${journal.number} ${description(journal.detail)}`;
    case 'currency':
      return journal.currency;
    case 'text':
      return column.text;
    case 'line_number':
      return String(at + 1);
    case 'account_code':
      return line.accountCode;
    case 'account_name':
      return line.accountName;
    case 'debit':
      return amountMinor > 0 ? amount(amountMinor, journal.currency) : '';
    case 'credit':
      return amountMinor < 0 ? amount(-amountMinor, journal.currency) : '';
    case 'amount':
      return amount(amountMinor, journal.currency);
    case 'size':
      return amount(Math.abs(amountMinor), journal.currency);
    case 'side':
      return amountMinor < 0 ? layout.creditWord : layout.debitWord;
    case 'option_code':
      return option()?.code ?? '';
    case 'option_name':
      return option()?.name ?? '';
    case 'category_name':
      return option()?.category ?? '';
  }
}

/** The rows of the file under its headings, before anything is quoted. */
export function fileRows(journals: Iterable<Journal>, layout: FileLayout): string[][] {
  const rows: string[][] = [];
  for (const journal of journals) {
    for (const [at, line] of journal.lines.entries()) {
      rows.push(
        layout.columns.map((column) => {
          if (column.first && at > 0 && fileColumns[column.holds].of === 'journal') return '';
          const words = cell(journal, line, at, column, layout);
          return column.most === null
            ? words
            : Array.from(words).slice(0, column.most).join('').trim();
        }),
      );
    }
  }
  return rows;
}

const separators = { comma: ',', semicolon: ';', tab: '\t' } as const;
const FORMULA_START = /^ *[=+\-@\t\r＝＋－＠]/u;
const AMOUNT = /^-?\d+(\.\d+)?$/;

/** The whole file, with CRLF line ends. */
export function fileText(journals: Iterable<Journal>, layout: FileLayout): string {
  const separator = separators[layout.separator];
  const field = (text: string): string => {
    const safe = FORMULA_START.test(text) && !AMOUNT.test(text) ? `'${text}` : text;
    return /["\r\n]/.test(safe) || safe.includes(separator)
      ? `"${safe.replaceAll('"', '""')}"`
      : safe;
  };
  const rows = fileRows(journals, layout);
  if (layout.header) rows.unshift(layout.columns.map((column) => column.heading));
  return rows.map((row) => `${row.map(field).join(separator)}\r\n`).join('');
}
