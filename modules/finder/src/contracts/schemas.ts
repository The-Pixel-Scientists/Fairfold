// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Building blocks for finder's schemas. Text is trimmed and free of
// characters that hide or reorder it; Postgres also refuses NUL. A checked
// list refuses a value with its own catalogue message, which a plain enum
// cannot carry through messageForIssue().

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { finderMessages, says, type FinderMessage } from './messages.ts';

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
/** The same, except a line break. */
const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** One line, such as a name or a title, which may not be empty. */
export function line(max: number, empty: FinderMessage) {
  return optionalLine(max).refine((value) => value !== '', says(empty));
}

/** One line that may be left empty. */
export function optionalLine(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .refine((value) => !HIDDEN.test(value), says(finderMessages.hiddenCharacters));
}

/** Paragraphs, with line breaks stored as `\n`. Empty means none. */
export function paragraphs(max: number) {
  return z
    .string()
    .overwrite((value) => value.replace(/\r\n?/g, '\n'))
    .trim()
    .max(max)
    .refine((value) => !HIDDEN_IN_TEXT.test(value), says(finderMessages.hiddenCharactersText));
}

/**
 * A value from a checked list in a request. Refused with `message`; the
 * OpenAPI document still lists the values.
 */
export function choice<const T extends readonly [string, ...string[]]>(
  values: T,
  message: FinderMessage,
) {
  const allowed: readonly string[] = values;
  // nosemgrep: tps-contracts-meta-claims-no-checks -- the enum lists exactly the values the z.enum(values) pipe below checks, for the OpenAPI document; refine() gives the catalogue message first (ADR 0004)
  return z
    .string()
    .refine((value) => allowed.includes(value), { ...says(message), abort: true })
    .meta({ enum: [...values] })
    .pipe(z.enum(values));
}

/** A whole number from `min` to `max`, refused with `message`. */
export function whole(min: number, max: number, message: FinderMessage) {
  return z
    .number()
    .refine((value) => Number.isInteger(value) && value >= min && value <= max, says(message));
}

export const dateSchema = z.iso.date();

export const timestampSchema = z.iso.datetime();

/** Where a page of a list starts, as the last page gave it. */
export const cursorSchema = z.string().min(1).max(200);

export const currencySchema = z.string().regex(/^[A-Z]{3}$/);

/** Currencies with no exchange rate recorded, whose bids are counted but not in the money. */
export const missingRatesSchema = z.array(currencySchema);

/** An amount in a currency's minor units. */
export const minorSchema = z.int().min(0);

export const nameSchema = z.strictObject({ id: idSchema, name: z.string() });
/** A member of staff, whose name is null once they have none on record. */
export const memberSchema = z.strictObject({ id: idSchema, name: z.string().nullable() });

export type Named = z.output<typeof nameSchema>;
export type Member = z.output<typeof memberSchema>;

/** An address on the web, or nothing. */
export const webAddress = (max: number) =>
  optionalLine(max).refine((value) => {
    if (value === '') return true;
    const url = URL.parse(value);
    return url !== null && (url.protocol === 'https:' || url.protocol === 'http:');
  }, says(finderMessages.website));

/** `true` or left out, as a query says it. */
export const flag = z.literal('true').optional();
