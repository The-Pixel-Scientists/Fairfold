// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The layout of the file an accounts package imports (ADR 0088). Every
// record is a journal: lines of debits and credits that come to the same.
// Packages differ in the columns they want, their order and headings, how a
// date is written, and how a debit is told from a credit. All of that is
// the organisation's to choose, starting from one of the layouts here.

import { z } from 'zod';

import { choice, issueOf, packageIdSchema, whole, HIDDEN } from './fields.ts';
import { financeMessages, says } from './messages.ts';

const keysOf = <T extends object>(record: T) =>
  Object.keys(record) as [keyof T & string, ...(keyof T & string)[]];

/**
 * What a column can hold. `of` says whether it is the journal's, and so the
 * same on each of its lines, or the line's own. The keys are kept in saved
 * layouts, so they stay as they are once shipped.
 */
export const fileColumns = {
  number: {
    label: 'Journal number',
    about: "Fairfold's number for the record, such as FF-7Q2M4K9ABC.",
    of: 'journal',
  },
  date: { label: 'Date', about: 'The day it is dated in your accounts.', of: 'journal' },
  due_on: {
    label: 'Due date',
    about: 'When money owed to you is due. Empty for everything else.',
    of: 'journal',
  },
  what: {
    label: 'What it is',
    about: 'Award, Payment, Payment sent back, Money paid back and so on.',
    of: 'journal',
  },
  detail: {
    label: 'What it is for',
    about: 'The programme, the project or the money owed.',
    of: 'journal',
  },
  bank_reference: {
    label: 'Bank reference',
    about:
      "The reference a payment has on your bank's statement, such as FFE202783647. Empty for anything that is not a payment Fairfold asked your bank for.",
    of: 'journal',
  },
  payee: { label: 'Who', about: 'Who was paid, or who pays you.', of: 'journal' },
  payee_reference: {
    label: 'Your code for them',
    about: 'Your finance system reference for the payee, such as a supplier number.',
    of: 'journal',
  },
  description: {
    label: 'Description',
    about:
      'What it is, who and what for, in one: "Payment, Mill Lane Arts, Warm Rooms". A payout says what each line is, such as its fees.',
    of: 'journal',
  },
  numbered: {
    label: 'Description with its number',
    about:
      'The same with the journal number first, for a package that groups lines by their words.',
    of: 'journal',
  },
  currency: { label: 'Currency', about: 'The three letters, such as GBP.', of: 'journal' },
  text: {
    label: 'The same words on every line',
    about: 'Words you choose, such as a tax code. Leave them out for an empty column.',
    of: 'journal',
  },
  line_number: { label: 'Line number', about: 'From 1 for each journal.', of: 'line' },
  account_code: { label: 'Account code', about: 'From your list of codes.', of: 'line' },
  account_name: { label: 'Account name', about: 'From your list of codes.', of: 'line' },
  debit: { label: 'Debit', about: 'The amount of a debit. Empty on a credit.', of: 'line' },
  credit: { label: 'Credit', about: 'The amount of a credit. Empty on a debit.', of: 'line' },
  amount: {
    label: 'Amount, with a minus for a credit',
    about: 'One column for both: 1250.00 is a debit and -1250.00 a credit.',
    of: 'line',
  },
  size: {
    label: 'Amount, without a sign',
    about: 'Use it with the column that says which side it is on.',
    of: 'line',
  },
  side: { label: 'Debit or credit', about: 'The word you choose for each side.', of: 'line' },
  option_code: {
    label: "A category's code",
    about: 'The code of the option a line is coded to, such as a department number.',
    of: 'line',
  },
  option_name: {
    label: "A category's option",
    about: 'The name of the option a line is coded to.',
    of: 'line',
  },
  category_name: {
    label: "A category's name",
    about: 'The name of the category itself, on lines that are coded to it.',
    of: 'line',
  },
} as const;

export type FileColumnKind = keyof typeof fileColumns;

/** The columns that need one of the organisation's categories chosen. */
export const isOfCategory = (holds: FileColumnKind): boolean =>
  holds === 'option_code' || holds === 'option_name' || holds === 'category_name';

/** The columns of plain words. Cut short, a figure, a date, a code or a name to match is a wrong one. */
const cutToFit: ReadonlySet<FileColumnKind> = new Set([
  'what',
  'detail',
  'payee',
  'description',
  'numbered',
]);

/** Whether a column can have a limit on its characters. */
export const canBeCut = (holds: FileColumnKind): boolean => cutToFit.has(holds);

export const fileDates = {
  uk: '31/03/2027',
  iso: '2027-03-31',
  us: '03/31/2027',
} as const;

export type FileDates = keyof typeof fileDates;

export const fileSeparators = { comma: 'A comma', semicolon: 'A semicolon', tab: 'A tab' } as const;

export type FileSeparator = keyof typeof fileSeparators;

export const MAX_FILE_COLUMNS = 40;

/** Words that may be empty, on one line. */
const mayBeEmpty = (max: number) =>
  z
    .string()
    .trim()
    .max(max, says(financeMessages.fileWords))
    .refine((value) => !HIDDEN.test(value), says(financeMessages.hiddenCharacters));

const sideWord = mayBeEmpty(20).refine((value) => value !== '', says(financeMessages.fileSide));

export const fileColumnSchema = z
  .strictObject({
    holds: choice(keysOf(fileColumns), financeMessages.fileHolds),
    heading: mayBeEmpty(100),
    /** For the column of the same words on every line. */
    text: mayBeEmpty(100),
    /** For a column about a category. */
    categoryId: packageIdSchema.nullable(),
    /** The most characters the package takes, for a column of plain words that has a limit. */
    most: whole(1, 300, financeMessages.fileMost).nullable(),
    /** Only on a journal's first line, for a column that is the journal's. */
    first: z.boolean(),
  })
  .superRefine(({ holds, categoryId, most }, ctx) => {
    if (most !== null && !canBeCut(holds)) {
      ctx.addIssue({ code: 'custom', path: ['most'], ...issueOf(financeMessages.fileCut) });
    }
    if (isOfCategory(holds) && categoryId === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['categoryId'],
        ...issueOf(financeMessages.accountsCategory),
      });
    }
  });

export type FileColumn = z.infer<typeof fileColumnSchema>;

/** Whether the columns say which account each line goes to, how much, and on which side. */
export function saysEnough(columns: readonly Pick<FileColumn, 'holds'>[]): boolean {
  const has = (...some: FileColumnKind[]) =>
    some.every((one) => columns.some((c) => c.holds === one));
  return (
    (has('account_code') || has('account_name')) &&
    (has('debit', 'credit') || has('amount') || has('size', 'side'))
  );
}

export const fileLayoutSchema = z
  .strictObject({
    columns: z
      .array(fileColumnSchema)
      .min(1, says(financeMessages.fileColumns))
      .max(MAX_FILE_COLUMNS, says(financeMessages.fileColumns)),
    header: z.boolean(),
    dates: choice(keysOf(fileDates), financeMessages.accountsAs),
    separator: choice(keysOf(fileSeparators), financeMessages.accountsAs),
    debitWord: sideWord,
    creditWord: sideWord,
  })
  .superRefine(({ columns, debitWord, creditWord }, ctx) => {
    if (!saysEnough(columns)) {
      ctx.addIssue({ code: 'custom', path: ['columns'], ...issueOf(financeMessages.fileColumns) });
    }
    if (debitWord === creditWord) {
      ctx.addIssue({ code: 'custom', path: ['creditWord'], ...issueOf(financeMessages.fileSides) });
    }
  });

export type FileLayout = z.infer<typeof fileLayoutSchema>;

/** Whether two layouts are the same, whatever order the database gives their keys back in. */
export function sameLayout(a: FileLayout, b: FileLayout): boolean {
  const written = (layout: FileLayout) => JSON.stringify(fileLayoutSchema.parse(layout));
  return written(a) === written(b);
}

/** The layouts to start from. Each is the package's own columns as published, for the organisation to check. */
export const fileStarts = {
  plain: {
    label: 'Another package',
    about:
      'A plain journal with a debit and a credit column, to change to what your package wants.',
  },
  sage50: {
    label: 'Sage 50',
    about:
      'For importing audit trail transactions, as JD and JC. Check that T9 is your code for no VAT.',
  },
  quickbooks: { label: 'QuickBooks Online', about: 'For importing journal entries.' },
  xero: {
    label: 'Xero',
    about: 'For importing manual journals, if you would rather not link Xero itself.',
  },
  intacct: {
    label: 'Sage Intacct',
    about: 'For importing general ledger journal entries. Check that GJ is your journal.',
  },
} as const;

export type FileStart = keyof typeof fileStarts;

export const fileStartKeys = keysOf(fileStarts);

const column = (
  holds: FileColumnKind,
  heading: string,
  change: Partial<Omit<FileColumn, 'holds' | 'heading'>> = {},
): FileColumn => ({
  holds,
  heading,
  text: '',
  categoryId: null,
  most: null,
  first: false,
  ...change,
});

/** A layout to start from, with a column for each of the organisation's first categories. */
export function startingLayout(
  start: FileStart,
  categories: readonly { readonly id: string; readonly name: string }[] = [],
): FileLayout {
  const [one, two] = categories;
  const base = {
    header: true,
    dates: 'uk',
    separator: 'comma',
    debitWord: 'Debit',
    creditWord: 'Credit',
  } as const;
  /** The category's column, or an empty one under the same heading until there is a category. */
  const coded = (
    holds: 'option_code' | 'option_name' | 'category_name',
    heading: string,
    category: { readonly id: string } | undefined,
  ) =>
    category === undefined
      ? column('text', heading)
      : column(holds, heading, { categoryId: category.id });
  switch (start) {
    case 'plain':
      return {
        ...base,
        columns: [
          column('number', 'Journal number'),
          column('date', 'Date'),
          column('description', 'Description'),
          column('account_code', 'Account code'),
          column('account_name', 'Account name'),
          ...categories.map((each) => column('option_name', each.name, { categoryId: each.id })),
          column('debit', 'Debit'),
          column('credit', 'Credit'),
          column('currency', 'Currency'),
        ],
      };
    case 'sage50':
      return {
        ...base,
        debitWord: 'JD',
        creditWord: 'JC',
        columns: [
          column('side', 'Type'),
          column('text', 'Account Reference'),
          column('account_code', 'Nominal A/C Code'),
          coded('option_code', 'Department Code', one),
          column('date', 'Date'),
          column('number', 'Reference'),
          column('description', 'Details', { most: 60 }),
          column('size', 'Net Amount'),
          column('text', 'Tax Code', { text: 'T9' }),
          column('text', 'Tax Amount', { text: '0.00' }),
        ],
      };
    case 'quickbooks':
      return {
        ...base,
        columns: [
          column('number', 'Journal No.'),
          column('date', 'Journal Date'),
          column('account_name', 'Account Name'),
          column('description', 'Description'),
          column('debit', 'Debits'),
          column('credit', 'Credits'),
          ...(one === undefined ? [] : [column('option_name', 'Class', { categoryId: one.id })]),
        ],
      };
    case 'xero':
      return {
        ...base,
        columns: [
          column('numbered', 'Narration'),
          column('date', 'Date'),
          column('detail', 'Description'),
          column('account_code', 'AccountCode'),
          column('text', 'TaxRate', { text: 'No VAT' }),
          column('amount', 'Amount'),
          coded('category_name', 'TrackingName1', one),
          coded('option_name', 'TrackingOption1', one),
          coded('category_name', 'TrackingName2', two),
          coded('option_name', 'TrackingOption2', two),
        ],
      };
    case 'intacct':
      return {
        ...base,
        dates: 'us',
        columns: [
          column('text', 'JOURNAL', { text: 'GJ', first: true }),
          column('date', 'DATE', { first: true }),
          column('description', 'DESCRIPTION', { most: 80, first: true }),
          column('number', 'REFERENCE_NO', { first: true }),
          column('line_number', 'LINE_NO'),
          column('account_code', 'ACCT_NO'),
          coded('option_code', 'LOCATION_ID', two),
          coded('option_code', 'DEPT_ID', one),
          column('detail', 'MEMO'),
          column('debit', 'DEBIT'),
          column('credit', 'CREDIT'),
        ],
      };
  }
}
