// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Gifts from a file, such as a giving platform's or a bank's export. The
// browser reads the file and says which column is which. The service checks
// each row, looks for the donor on the shared record and for a gift it
// already has, and records nothing until a person has looked.

import { idSchema } from '@pixel-scientists/domain';
import {
  columnsNamed,
  currencyOf,
  currencySchema,
  groupedByFullStop,
  otherCurrencyIn,
} from '@pixel-scientists/domain/platform';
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
export const guessColumns = (row: readonly string[]): Partial<Record<ImportField, number>> =>
  columnsNamed(row, headings);

/**
 * An amount as a file writes it, in minor units, or null. `digits` is the
 * currency's own. A comma only ever sets off thousands: "12,50" is how some
 * countries write twelve and a half, and is not read as 1,250. "25.000" is
 * how the same countries write twenty-five thousand, and is not read as 25.
 */
export function readAmount(value: string, digits = 2): number | null {
  const text = value.trim().replaceAll(/[£$€\s]|[A-Z]{3}/g, '');
  const found = /^\+?(\d{1,10}|\d{1,3}(?:,\d{3}){1,3})(?:\.(\d{1,6}))?$/.exec(text);
  if (found === null) return null;
  const [, grouped = '', rest = ''] = found;
  // "25.000" is twenty-five thousand in a file from another country: refused.
  if (groupedByFullStop(text.replace(/^\+/, ''), digits)) return null;
  const whole = grouped.replaceAll(',', '');
  if (/[1-9]/.test(rest.slice(digits))) return null;
  return Number(whole) * 10 ** digits + Number(rest.slice(0, digits).padEnd(digits, '0') || '0');
}

/**
 * Says so where an amount is in another currency than the file was said to be
 * in, by its sign or its code, or null. readAmount passes over both.
 */
export function inAnotherCurrency(value: string, currency: string): string | null {
  if (!/\d/.test(value)) return null;
  const other =
    otherCurrencyIn(value, currencyOf(currency)) ??
    // A code we do not know is no more the file's own currency than one we do.
    value.match(/[A-Z]{3}/g)?.find((code) => code !== currency);
  return other === undefined ? null : `It is in ${other}, not ${currency}.`;
}

/**
 * The words a gift keeps where the file named somebody and the gift will not.
 * The service works them out again, to know such a gift when its file comes
 * a second time.
 */
export const noteNaming = ({
  note,
  name,
}: {
  readonly note: string;
  readonly name: string;
}): string =>
  (name === '' ? note : [note, `The file named ${name}.`].filter(Boolean).join(' ')).slice(0, 500);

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

/** `several` people have the name, so nobody was chosen. */
export const matchKinds = ['reference', 'email', 'name', 'several', 'none'] as const;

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
  /** Empty for somebody who has none. */
  email: optionalLine(254).refine(
    (value) => value === '' || EMAIL.test(value),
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
