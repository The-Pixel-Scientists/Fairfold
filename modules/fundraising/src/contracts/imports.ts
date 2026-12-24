// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Gifts from a file, such as a giving platform's or a bank's export. The
// browser reads the file and says which column is which. The service checks
// each row, looks for the donor on the shared record and for a gift it
// already has, and records nothing until a person has looked.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { supporterNameSchema } from './gifts.ts';
import { fundraisingMessages, says } from './messages.ts';
import {
  amount,
  day,
  keyOf,
  line,
  optionalLine,
  REFERENCE_PATTERN,
  shaped,
  timestampSchema,
} from './schemas.ts';

export const MAX_IMPORT_ROWS = 1000;

export const importFields = [
  'receivedOn',
  'amount',
  'name',
  'firstName',
  'lastName',
  'email',
  'reference',
  'note',
] as const;

export type ImportField = (typeof importFields)[number];

export const importFieldLabels: Readonly<Record<ImportField, string>> = {
  receivedOn: 'Day it came in',
  amount: 'Amount',
  name: 'Donor’s name',
  firstName: 'Donor’s first name',
  lastName: 'Donor’s last name',
  email: 'Donor’s email address',
  reference: 'Reference',
  note: 'Note',
};

/** Words a heading is known by, for a first guess at which column is which. */
const headings: Readonly<Record<ImportField, readonly string[]>> = {
  receivedOn: ['date', 'donation date', 'received', 'date received', 'transaction date', 'paid on'],
  amount: ['amount', 'donation amount', 'gross', 'value', 'donation', 'credit', 'gross amount'],
  name: ['name', 'donor', 'donor name', 'full name', 'supporter', 'description'],
  firstName: ['first name', 'firstname', 'given name', 'donor first name', 'forename'],
  lastName: ['last name', 'lastname', 'surname', 'family name', 'donor last name'],
  email: ['email', 'email address', 'e-mail', 'donor email'],
  reference: ['reference', 'donation reference', 'transaction id', 'ref', 'donation id', 'id'],
  note: ['note', 'message', 'comment', 'notes', 'donor message'],
};

/** Which column each part of a gift is probably in, by its heading. */
export function guessColumns(row: readonly string[]): Partial<Record<ImportField, number>> {
  const words = row.map((heading) =>
    heading
      .trim()
      .toLowerCase()
      .replaceAll(/[_\s]+/g, ' '),
  );
  const found: Partial<Record<ImportField, number>> = {};
  for (const field of importFields) {
    const at = words.findIndex((heading) => headings[field].includes(heading));
    if (at !== -1) found[field] = at;
  }
  return found;
}

/** The rows of a file with values separated by commas, semicolons or tabs. */
export function readCsv(file: string): string[][] {
  const text = file.replace(/^\uFEFF/, '');
  const first = text.slice(0, Math.max(0, text.search(/\r|\n/)) || undefined);
  const counts = [',', ';', '\t'].map((mark) => [mark, first.split(mark).length] as const);
  const [separator = ','] = counts.toSorted((a, b) => b[1] - a[1])[0] ?? [];
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  const endRow = () => {
    row.push(value);
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
    [row, value] = [[], ''];
  };
  for (let at = 0; at < text.length; at += 1) {
    const letter = text.charAt(at);
    if (quoted) {
      if (letter !== '"') value += letter;
      else if (text.charAt(at + 1) === '"') {
        value += '"';
        at += 1;
      } else quoted = false;
    } else if (letter === '"' && value === '') quoted = true;
    else if (letter === separator) {
      row.push(value);
      value = '';
    } else if (letter === '\n') endRow();
    else if (letter !== '\r') value += letter;
    else if (text.charAt(at + 1) !== '\n') endRow();
  }
  if (value !== '' || row.length > 0) endRow();
  return rows;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * A day as a file writes it, or null. A day written with slashes is read
 * day first, as it is written in the United Kingdom.
 */
export function readDay(value: string): string | null {
  const text = value.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(text);
  const uk = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?: .*)?$/.exec(text);
  const named = /^(\d{1,2})[ -]([a-z]{3,9})[ -](\d{4}|\d{2})$/i.exec(text);
  const parts =
    iso !== null
      ? [iso[1], iso[2], iso[3]]
      : uk !== null
        ? [uk[3], uk[2], uk[1]]
        : named !== null
          ? [
              named[3],
              String(MONTHS.indexOf((named[2] ?? '').slice(0, 3).toLowerCase()) + 1),
              named[1],
            ]
          : null;
  if (parts === null) return null;
  const [year = '', month = '', on = ''] = parts;
  const day = `${year.length === 2 ? `20${year}` : year}-${month.padStart(2, '0')}-${on.padStart(2, '0')}`;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day ? day : null;
}

/** An amount as a file writes it, in minor units, or null. `digits` is the currency's own. */
export function readAmount(value: string, digits = 2): number | null {
  const text = value.trim().replaceAll(/[£$€,\s]|[A-Z]{3}/g, '');
  const found = /^\+?(\d{1,10})(?:\.(\d{1,6}))?$/.exec(text);
  if (found === null) return null;
  const [, whole = '', rest = ''] = found;
  if (/[1-9]/.test(rest.slice(digits))) return null;
  return Number(whole) * 10 ** digits + Number(rest.slice(0, digits).padEnd(digits, '0') || '0');
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const importRow = {
  receivedOn: day(fundraisingMessages.receivedOn),
  amountMinor: amount(fundraisingMessages.amount),
  reference: shaped(REFERENCE_PATTERN, fundraisingMessages.reference).nullable(),
  note: optionalLine(500),
};

/** What every gift in the file has in common. */
const shared = {
  currency: currencySchema,
  methodKey: keyOf(fundraisingMessages.method),
  campaignId: idSchema.nullable(),
  fundId: idSchema.nullable(),
};

const rowsOf = <T extends z.ZodType>(row: T) =>
  z
    .array(row)
    .min(1, says(fundraisingMessages.importRows))
    .max(MAX_IMPORT_ROWS, says(fundraisingMessages.importRows));

export const importCheckSchema = z.strictObject({
  ...shared,
  rows: rowsOf(z.strictObject({ ...importRow, name: optionalLine(200), email: optionalLine(254) })),
});

export type ImportCheck = z.infer<typeof importCheckSchema>;

export const matchKinds = ['reference', 'email', 'name', 'none'] as const;

/** What was found for each row, in the order they were sent. */
export const importCheckedSchema = z.object({
  rows: z.array(
    z.object({
      donor: supporterNameSchema.nullable(),
      /** How the donor was found. A name alone is a guess for a person to check. */
      by: z.enum(matchKinds),
      /** A gift already recorded that looks like the same one. */
      duplicate: z.boolean(),
      /** The regular gift or pledge it would count towards. */
      promiseId: idSchema.nullable(),
    }),
  ),
});

export type ImportChecked = z.infer<typeof importCheckedSchema>;

export const newDonorSchema = z.strictObject({
  firstName: line(100, fundraisingMessages.personName),
  lastName: line(100, fundraisingMessages.personName),
  email: optionalLine(254).refine(
    (value) => EMAIL.test(value),
    says(fundraisingMessages.personEmail),
  ),
});

export type NewDonor = z.infer<typeof newDonorSchema>;

export const giftImportSchema = z.strictObject({
  fileName: line(200, fundraisingMessages.importName),
  ...shared,
  rows: rowsOf(
    z.strictObject({
      ...importRow,
      /** Someone on the shared record, someone to add to it, or nobody named. */
      donorId: idSchema.nullable(),
      newDonor: newDonorSchema.nullable(),
      promiseId: idSchema.nullable(),
    }),
  ),
});

export type GiftImport = z.infer<typeof giftImportSchema>;

export const giftImportedSchema = z.object({
  id: idSchema,
  fileName: z.string(),
  gifts: z.int(),
  at: timestampSchema,
});

export type GiftImported = z.infer<typeof giftImportedSchema>;

export const giftImportListSchema = z.object({ imports: z.array(giftImportedSchema) });

export type GiftImportList = z.infer<typeof giftImportListSchema>;
