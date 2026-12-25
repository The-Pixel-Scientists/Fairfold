// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An answer as the person who gave it saw it: the words of the option they
// chose and the headings of the table they filled in, where the stored answer
// holds only their codes. Amounts, numbers and dates stay as they are, for
// whoever shows them to write in the reader's own format.

import { z } from 'zod';

import { countryName } from '../platform/countries.ts';
import { moneySchema } from '../platform/money.ts';
import { addressSchema, type Address } from './answers.ts';
import type { Question } from './definition.ts';

/** One value: text, a number, yes or no, an amount, or nothing. */
export const plainWordsSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  moneySchema,
  z.null(),
]);

export type PlainWords = z.output<typeof plainWordsSchema>;

/** One value, a list of things chosen, or a table with its headings. */
export const answerWordsSchema = z.union([
  plainWordsSchema,
  z.array(z.string()),
  z.strictObject({
    columns: z.array(z.string()),
    rows: z.array(z.array(plainWordsSchema)),
  }),
]);

export type AnswerWords = z.output<typeof answerWordsSchema>;

interface Options {
  readonly options?: readonly { readonly value: string; readonly label: string }[];
}

/** The option's own words, or the text itself where it is not one. */
const labelOf = (field: Options, value: string): string =>
  field.options?.find((option) => option.value === value)?.label ?? value;

const addressWords = ({ country, ...lines }: Partial<Address>): string =>
  [
    lines.line1,
    lines.line2,
    lines.town,
    lines.county,
    lines.postcode,
    country === undefined ? undefined : countryName(country),
  ]
    .filter((line) => line !== undefined && line !== '')
    .join(', ');

function plain(field: Options, value: unknown): PlainWords {
  if (typeof value === 'string') return labelOf(field, value);
  const read = plainWordsSchema.safeParse(value ?? null);
  // An answer from an older form may not fit; its text still belongs to the person.
  return read.success ? read.data : JSON.stringify(value);
}

/** The answer in the form's own words. What a question no longer lists is shown as it was stored. */
export function answerWords(field: Question, value: unknown): AnswerWords {
  if (field.type === 'file') {
    const files = Array.isArray(value) ? value.length : 0;
    return files === 1 ? '1 file' : `${String(files)} files`;
  }
  if (field.type === 'table' && Array.isArray(value)) {
    return {
      columns: field.columns.map(({ label }) => label),
      rows: value.map((row: Record<string, unknown>) =>
        field.columns.map((column) => plain('options' in column ? column : {}, row[column.id])),
      ),
    };
  }
  if (field.type === 'uk_address' || field.type === 'address') {
    const address = addressSchema.partial().safeParse(value);
    if (address.success) return addressWords(address.data);
  }
  const chosen = 'options' in field ? field : {};
  if (Array.isArray(value)) return value.map((item) => labelOf(chosen, String(item)));
  return plain(chosen, value);
}
