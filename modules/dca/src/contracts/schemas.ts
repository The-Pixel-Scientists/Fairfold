// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Building blocks for funds' schemas. Text is trimmed and free of
// characters that hide or reorder it; Postgres also refuses NUL. A checked
// list refuses a value with its own catalogue message, which a plain enum
// cannot carry through messageForIssue().

import { MAX_MONEY_MINOR, visibleWords } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { dcaMessages, says, type DcaMessage } from './messages.ts';

/** The key of something an organisation names for itself, such as a stage. */
export const KEY_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;

/** A number a project, a contract or a cost is known by, here or in the accounts. */
export const REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$/;

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
/** The same, except a line break. */
const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** One line, such as a name or a title, which may not be empty. */
export function line(max: number, empty: DcaMessage) {
  return optionalLine(max).refine((value) => value !== '', says(empty));
}

/** One line that may be left empty. */
export function optionalLine(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .refine((value) => !HIDDEN.test(value), says(dcaMessages.hiddenCharacters));
}

/** Paragraphs, with line breaks stored as `\n`. Empty means none. */
export function paragraphs(max: number) {
  return z
    .string()
    .overwrite((value) => value.replace(/\r\n?/g, '\n'))
    .trim()
    .max(max)
    .refine((value) => !HIDDEN_IN_TEXT.test(value), says(dcaMessages.hiddenCharactersText));
}

/**
 * A value from a checked list in a request. Refused with `message`; the
 * OpenAPI document still lists the values.
 */
export function choice<const T extends readonly [string, ...string[]]>(
  values: T,
  message: DcaMessage,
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
export function whole(min: number, max: number, message: DcaMessage) {
  return z
    .number()
    .refine((value) => Number.isInteger(value) && value >= min && value <= max, says(message));
}

/** Text in one shape, such as a reference. */
export const shaped = (pattern: RegExp, message: DcaMessage) =>
  z
    .string()
    .trim()
    .refine((value) => pattern.test(value), says(message));

/** Which of the organisation's own words something is, by its key. */
export const keyOf = (message: DcaMessage) => shaped(KEY_PATTERN, message);

export const dateSchema = z.iso.date();

/** A date a member enters, no earlier than 2000 and no later than 2100. */
export function day(message: DcaMessage) {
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

/** An amount in minor units a member enters, from `min` up to the most the service records (ADR 0041). */
export const amount = (message: DcaMessage, min = 1) => whole(min, MAX_MONEY_MINOR, message);

/** A page number in a query, from 1. */
export const pageSchema = z.coerce.number().int().min(1).max(100_000).default(1);

/** Words to search by, in a query. */
export const searchSchema = z
  .string()
  .overwrite(visibleWords)
  .trim()
  .max(100, says(dcaMessages.searchTooLong))
  .default('');

/** What a refinement adds to an issue for a message from the catalogue. */
export const issueOf = (message: DcaMessage) => ({ message, params: says(message).params });

/** Whether two days are in order, or either is left out. */
export const inOrder = (from: string | null, to: string | null): boolean =>
  from === null || to === null || to >= from;
