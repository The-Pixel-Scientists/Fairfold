// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Building blocks for the schemas of money owed and of the link to an
// accounts package. Text is trimmed and free of characters that hide or
// reorder it; Postgres also refuses NUL. A checked list refuses a value
// with its own catalogue message, which a plain enum cannot carry through
// messageForIssue().

import { MAX_MONEY_MINOR, visibleWords } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { financeMessages, says, type FinanceMessage } from './messages.ts';

export const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
/** The same, except a line break. */
const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** One line, such as a name or a title, which may not be empty. */
export function line(max: number, empty: FinanceMessage) {
  return z
    .string()
    .trim()
    .max(max)
    .refine((value) => !HIDDEN.test(value), says(financeMessages.hiddenCharacters))
    .refine((value) => value !== '', says(empty));
}

/** Paragraphs, with line breaks stored as `\n`. Empty means none. */
export function paragraphs(max: number, tooLong: FinanceMessage) {
  return z
    .string()
    .overwrite((value) => value.replace(/\r\n?/g, '\n'))
    .trim()
    .max(max, says(tooLong))
    .refine((value) => !HIDDEN_IN_TEXT.test(value), says(financeMessages.hiddenCharactersText));
}

/** Paragraphs that may not be empty. */
export const words = (max: number, message: FinanceMessage) =>
  paragraphs(max, message).refine((value) => value !== '', says(message));

/**
 * A value from a checked list in a request. Refused with `message`; the
 * OpenAPI document still lists the values.
 */
export function choice<const T extends readonly [string, ...string[]]>(
  values: T,
  message: FinanceMessage,
) {
  const allowed: readonly string[] = values;
  // nosemgrep: tps-contracts-meta-claims-no-checks -- the enum lists exactly the values the z.enum(values) pipe below checks, for the OpenAPI document; refine() gives the catalogue message first (ADR 0004)
  return z
    .string()
    .refine((value) => allowed.includes(value), { ...says(message), abort: true })
    .meta({ enum: [...values] })
    .pipe(z.enum(values));
}

/** Text in one shape, such as a code. A plain regex() would drop `message` for a general one. */
export const shaped = (pattern: RegExp, message: FinanceMessage) =>
  z
    .string()
    .trim()
    .refine((value) => pattern.test(value), says(message));

/** A whole number from `min` to `max`, refused with `message`. */
export function whole(min: number, max: number, message: FinanceMessage) {
  return z
    .number()
    .refine((value) => Number.isInteger(value) && value >= min && value <= max, says(message));
}

export const dateSchema = z.iso.date();

/** A date a member enters, no earlier than 2000 and no later than 2100. */
export function day(message: FinanceMessage) {
  // nosemgrep: tps-contracts-meta-claims-no-checks -- the format is the one the dateSchema pipe below checks, for the OpenAPI document; refine() gives the catalogue message first (ADR 0004)
  return z
    .string()
    .refine(
      (value) =>
        dateSchema.safeParse(value).success && value >= '2000-01-01' && value < '2101-01-01',
      { ...says(message), abort: true },
    )
    .meta({ format: 'date' })
    .pipe(dateSchema);
}

export const timestampSchema = z.iso.datetime();

/** An amount in minor units a member enters, up to the most the service records (ADR 0041). */
export const amount = (message: FinanceMessage) => whole(1, MAX_MONEY_MINOR, message);

/** A page number in a query, from 1. */
export const pageSchema = z.coerce.number().int().min(1).max(100_000).default(1);

/** Words to search by, in a query. */
export const searchSchema = z
  .string()
  .overwrite(visibleWords)
  .trim()
  .max(100, says(financeMessages.searchTooLong))
  .default('');

/** The key of something an organisation names for itself, such as a kind of money owed. */
export const KEY_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;

/** Reports every entry whose `read` is the same as an earlier one's. */
export function onceEach<T>(
  ctx: z.RefinementCtx,
  entries: readonly T[],
  path: (index: number) => (string | number)[],
  read: (entry: T) => string,
  message: FinanceMessage,
): void {
  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    if (seen.has(read(entry))) {
      ctx.addIssue({ code: 'custom', path: path(index), ...issueOf(message) });
    }
    seen.add(read(entry));
  });
}

/** What a refinement adds to an issue for a message from the catalogue. */
export const issueOf = (message: FinanceMessage) => ({ message, params: says(message).params });

/** A code of the accounts package's, such as an account's. */
export const accountCodeSchema = shaped(
  /^[A-Za-z0-9 ._:/#-]{1,100}$/,
  financeMessages.accountsCode,
);

/** The accounts package's own id for something, such as a category. */
export const packageIdSchema = shaped(/^[A-Za-z0-9_-]{1,100}$/, financeMessages.accountsOption);
