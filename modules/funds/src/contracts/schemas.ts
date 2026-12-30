// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Building blocks for funds' schemas. Text is trimmed and free of
// characters that hide or reorder it; Postgres also refuses NUL. A checked
// list refuses a value with its own catalogue message, which a plain enum
// cannot carry through messageForIssue().

import { MAX_MONEY_MINOR, visibleWords } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { fundsMessages, says, type FundsMessage } from './messages.ts';

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
/** The same, except a line break. */
const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** One line, such as a name or a title, which may not be empty. */
export function line(max: number, empty: FundsMessage) {
  return optionalLine(max).refine((value) => value !== '', says(empty));
}

/** One line that may be left empty. */
export function optionalLine(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .refine((value) => !HIDDEN.test(value), says(fundsMessages.hiddenCharacters));
}

/** Paragraphs, with line breaks stored as `\n`. Empty means none. */
export function paragraphs(max: number) {
  return z
    .string()
    .overwrite((value) => value.replace(/\r\n?/g, '\n'))
    .trim()
    .max(max)
    .refine((value) => !HIDDEN_IN_TEXT.test(value), says(fundsMessages.hiddenCharactersText));
}

/**
 * A value from a checked list in a request. Refused with `message`; the
 * OpenAPI document still lists the values.
 */
export function choice<const T extends readonly [string, ...string[]]>(
  values: T,
  message: FundsMessage,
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
export function whole(min: number, max: number, message: FundsMessage) {
  return z
    .number()
    .refine((value) => Number.isInteger(value) && value >= min && value <= max, says(message));
}

export const dateSchema = z.iso.date();

export const timestampSchema = z.iso.datetime();

/** An amount in minor units a member enters, from `min` up to the most the service records (ADR 0041). */
export const amount = (message: FundsMessage, min = 1) => whole(min, MAX_MONEY_MINOR, message);

/** A page number in a query, from 1. */
export const pageSchema = z.coerce.number().int().min(1).max(100_000).default(1);

/** Words to search by, in a query. */
export const searchSchema = z
  .string()
  .overwrite(visibleWords)
  .trim()
  .max(100, says(fundsMessages.searchTooLong))
  .default('');

/** A day in the years the database keeps, so that a mistyped year is refused beside its field. */
export const dayInRange = dateSchema.refine(
  (day) => day >= '2000-01-01' && day < '2101-01-01',
  says(fundsMessages.dayRange),
);
