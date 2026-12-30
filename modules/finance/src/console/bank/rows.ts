// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A bank's export read into the money that went out, in the browser. Nothing
// here is sent anywhere: money coming in is counted, and the words on a line
// are only used to find its payment.
//
// Banks show money going out in two ways. Some have a column for it, such as
// "Paid out", and some have one column of amounts with a minus sign on what
// went out.

import {
  columnsNamed,
  isSignOf,
  otherCurrencyIn,
  readAmount,
  readDay,
} from '@pixel-scientists/domain/platform';
import type { CsvRow, Currency } from '@pixel-scientists/domain/platform';

/** The rows of the file that are not blank, each with its number as a spreadsheet shows it. */
export type BankRows = readonly CsvRow[];

export const bankFields = ['leftOn', 'out', 'words', 'more', 'currency'] as const;

export type BankField = (typeof bankFields)[number];

export const bankLabels: Readonly<Record<BankField, string>> = {
  leftOn: 'Day',
  out: 'Money out, or the amount',
  words: 'Description',
  more: 'Another column that says who was paid',
  currency: 'Currency, where each line has its own',
};

/** Which column holds each part of a line, counting from 0. */
export type Columns = Readonly<Partial<Record<BankField, number | undefined>>>;

/** How the amounts column shows that money went out. */
export const signs = {
  any: 'It holds only money going out',
  minus: 'Money going out has a minus sign, brackets or DR',
  plus: 'Money going out has no sign, and money coming in has a minus sign or CR',
} as const;

export type Sign = keyof typeof signs;

/** A file opened, with a first guess at how to read it. */
export interface Opened {
  /** From the row that names the columns down, where one does. */
  readonly rows: BankRows;
  readonly headings: boolean;
  readonly columns: Columns;
  readonly sign: Sign;
}

export interface ReadLine {
  /** Its row in the file, as a spreadsheet numbers it. */
  readonly line: number;
  readonly leftOn: string;
  readonly amountMinor: number;
  /** What the bank says, for a person to read. */
  readonly words: string;
  /** Every cell of the row, to look for a reference or a name in. */
  readonly all: string;
}

export interface UnreadLine {
  readonly line: number;
  readonly why: string;
}

export interface ReadFile {
  readonly read: readonly ReadLine[];
  readonly unread: readonly UnreadLine[];
  /** How many rows were not money going out. */
  readonly left: number;
  /** The first and last days in the file, with those of money coming in. */
  readonly days: { readonly first: string; readonly last: string } | null;
}

/** Some banks put the account and the dates it covers above the headings. */
const PREAMBLE = 20;
const WORDS = 200;
const ALL = 2000;

/** Headings of a column that holds only money going out. */
const outHeadings = [
  'paid out',
  'money out',
  'debit amount',
  'debit',
  'debits',
  'amount out',
  'payments out',
  'withdrawal',
  'withdrawals',
  'withdrawn',
  'out',
];
/** Headings of a column of amounts either way, with a sign. */
const amountHeadings = ['amount', 'value', 'transaction amount'];

const headings = {
  leftOn: [
    'date',
    'transaction date',
    'date posted',
    'posting date',
    'posted date',
    'completed date',
    'date completed',
    'value date',
    'day',
  ],
  words: [
    'transaction description',
    'description',
    'details',
    'transaction details',
    'narrative',
    'memo',
    'reference',
    'particulars',
  ],
  more: [
    'counter party',
    'counterparty',
    'name',
    'payee',
    'beneficiary',
    'reference',
    'payment reference',
    'notes',
    'notes and #tags',
  ],
  currency: ['currency', 'currency code', 'transaction currency', 'ccy'],
} as const satisfies Partial<Record<BankField, readonly string[]>>;

/** `Paid out (£)` and `Amount (GBP)` without the currency. */
const plain = (heading: string) => heading.replace(/\s*\((?:£|€|\$|[A-Z]{3})\)\s*$/i, '');

/** How a column probably shows money going out, from its heading. */
export const signOf = (heading: string): Sign =>
  columnsNamed([plain(heading)], { out: outHeadings }).out === undefined ? 'minus' : 'any';

function guess(cells: readonly string[]): { columns: Columns; sign: Sign } {
  const row = cells.map(plain);
  const { leftOn, words, currency } = columnsNamed(row, headings);
  const more = columnsNamed(
    row.map((cell, index) => (index === words ? '' : cell)),
    { more: headings.more },
  ).more;
  const { out } = columnsNamed(row, { out: outHeadings });
  const { amount } = columnsNamed(row, { amount: amountHeadings });
  return {
    columns: { leftOn, out: out ?? amount, words, more, currency },
    sign: out === undefined ? 'minus' : 'any',
  };
}

/** A cell that could be an amount: digits, with a sign or a currency at most. */
const isAmount = (cell: string) =>
  /^[-+\u2212(£$€\s]*\d[\d,]*(?:\.\d+)?\s*(?:\)|-|CR|DR)?$/i.test(cell.trim());

/** Reads the columns of a file with no headings from its first row, as HSBC's are. */
function guessFromValues(cells: readonly string[]): Columns {
  const at = (index: number) => (index === -1 ? undefined : index);
  const leftOn = cells.findIndex((cell) => readDay(cell) !== null);
  const out = cells.findIndex((cell, index) => index !== leftOn && isAmount(cell));
  const longest = cells.reduce(
    (best, cell, index) =>
      index !== leftOn &&
      index !== out &&
      !isAmount(cell) &&
      cell.trim().length > (cells[best] ?? '').trim().length
        ? index
        : best,
    -1,
  );
  return { leftOn: at(leftOn), out: at(out), words: at(longest) };
}

/** Finds the row that names the columns, and guesses what each holds. */
export function openRows(rows: BankRows): Opened {
  for (const [index, { cells }] of rows.slice(0, PREAMBLE).entries()) {
    const { columns, sign } = guess(cells);
    if (columns.leftOn !== undefined && columns.out !== undefined) {
      return { rows: rows.slice(index), headings: true, columns, sign };
    }
  }
  const first = rows[0]?.cells ?? [];
  const columns = guessFromValues(first);
  return columns.leftOn !== undefined && columns.out !== undefined
    ? { rows, headings: false, columns, sign: 'minus' }
    : { rows, headings: true, columns: {}, sign: 'minus' };
}

/** Whether no column is known yet and no row has a day beside an amount, so it is probably not a bank's. */
export const looksUnlikeABank = ({ columns, rows }: Pick<Opened, 'columns' | 'rows'>): boolean =>
  bankFields.every((field) => columns[field] === undefined) &&
  !rows.slice(0, 2 * PREAMBLE).some(({ cells }) => {
    const day = cells.findIndex((cell) => readDay(cell) !== null);
    return day !== -1 && cells.some((cell, index) => index !== day && isAmount(cell));
  });

/** A minus sign before or after, or brackets: how most banks write money going out. */
const isMinus = (amount: string) => /^[^\d]*[-\u2212(]|[-\u2212]$/.test(amount);
/** DR or CR after the amount, with a space or without: a debit goes out whatever the sign. */
const isDebit = (amount: string) => /(?<![a-z])DR$/i.test(amount);
const isCredit = (amount: string) => /(?<![a-z])CR$/i.test(amount);
/** Nothing, nought or a dash. */
const isNothing = (amount: string) => /^[^\p{L}1-9]*$/u.test(amount);

/** The amount without its sign, brackets, CR or DR. */
const unsigned = (amount: string) =>
  amount
    .replace(/\s*(?<![a-z])[CD]R$/i, '')
    .replaceAll(/[-+\u2212()]/g, '')
    .trim();

const tidy = (text: string, most: number) =>
  text
    .replaceAll(/[\p{C}\p{Z}]+/gu, ' ')
    .trim()
    .slice(0, most);

/** What a currency is called, such as US DOLLAR. */
const nameOf = (currency: Currency) =>
  (new Intl.DisplayNames('en', { type: 'currency' }).of(currency) ?? currency).toUpperCase();

/**
 * The currency a line is in where that is not the account's, or null: as its
 * amount says, or its own column, or the heading over the amounts.
 */
function inAnother(
  { amount, named, heading }: { amount: string; named: string; heading: string },
  currency: Currency,
): string | null {
  const said = named.toUpperCase();
  const isOurs =
    said === '' ||
    said.includes(currency) ||
    isSignOf(said, currency) ||
    said.includes(nameOf(currency)) ||
    (currency === 'GBP' && /POUND|STERLING/.test(said));
  if (!isOurs) return otherCurrencyIn(said, currency) ?? named.slice(0, 60);
  const [over = ''] = /\((?:£|€|\$|[A-Z]{3})\)\s*$/i.exec(heading) ?? [];
  return otherCurrencyIn(amount, currency) ?? otherCurrencyIn(over.toUpperCase(), currency);
}

/** Reads the lines on which money went out. */
export function readBankFile(
  file: Opened,
  { today, currency }: { today: string; currency: Currency },
): ReadFile {
  const { rows, columns, sign } = file;
  const read: ReadLine[] = [];
  const unread: UnreadLine[] = [];
  const days: string[] = [];
  const heading = file.headings ? (rows[0]?.cells[columns.out ?? -1] ?? '') : '';
  let left = 0;
  rows.forEach(({ row: line, cells }, index) => {
    if (file.headings && index === 0) return;
    const cell = (field: BankField) => {
      const at = columns[field];
      return at === undefined ? '' : (cells[at] ?? '').trim();
    };
    const amount = cell('out');
    const leftOn = readDay(cell('leftOn'));
    if (leftOn !== null && leftOn <= today) days.push(leftOn);
    const isOut =
      sign === 'any' ||
      isDebit(amount) ||
      (!isCredit(amount) && (sign === 'minus' ? isMinus(amount) : !isMinus(amount)));
    if (isNothing(amount) || !isOut) {
      left += 1;
      return;
    }
    const amountMinor = readAmount(unsigned(amount), currency);
    const other = inAnother({ amount, named: cell('currency'), heading }, currency);
    if (other !== null) {
      unread.push({ line, why: `It is in ${other}, not ${currency}.` });
    } else if (amountMinor === null) {
      unread.push({ line, why: `“${amount.slice(0, 60)}” is not an amount we can read.` });
    } else if (leftOn === null) {
      unread.push({ line, why: `“${cell('leftOn').slice(0, 60)}” is not a day we can read.` });
    } else if (leftOn > today) {
      unread.push({ line, why: 'Its day is in the future.' });
    } else {
      read.push({
        line,
        leftOn,
        amountMinor,
        words: tidy([cell('words'), cell('more')].join(' '), WORDS),
        all: tidy(cells.join(' '), ALL),
      });
    }
  });
  const [first] = days.sort();
  const last = days.at(-1);
  return {
    read,
    unread,
    left,
    days: first === undefined || last === undefined ? null : { first, last },
  };
}
