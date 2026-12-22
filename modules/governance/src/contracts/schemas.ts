// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Building blocks for governance's schemas. Text is trimmed and free of
// characters that hide or reorder it; Postgres also refuses NUL. A checked
// list refuses a value with its own catalogue message, which a plain enum
// cannot carry through messageForIssue().

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { governanceMessages, says, type GovernanceMessage } from './messages.ts';

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
/** The same, except a line break. */
const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** One line, such as a name or a title, which may not be empty. */
export function line(max: number, empty: GovernanceMessage) {
  return optionalLine(max).refine((value) => value !== '', says(empty));
}

/** One line that may be left empty. */
export function optionalLine(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .refine((value) => !HIDDEN.test(value), says(governanceMessages.hiddenCharacters));
}

/** Paragraphs, with line breaks stored as `\n`. Empty means none. */
export function paragraphs(max: number) {
  return z
    .string()
    .overwrite((value) => value.replace(/\r\n?/g, '\n'))
    .trim()
    .max(max)
    .refine((value) => !HIDDEN_IN_TEXT.test(value), says(governanceMessages.hiddenCharactersText));
}

/**
 * A value from a checked list in a request. Refused with `message`; the
 * OpenAPI document still lists the values.
 */
export function choice<const T extends readonly [string, ...string[]]>(
  values: T,
  message: GovernanceMessage,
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
export function whole(min: number, max: number, message: GovernanceMessage) {
  return z
    .number()
    .refine((value) => Number.isInteger(value) && value >= min && value <= max, says(message));
}

export const dateSchema = z.iso.date();

export const timestampSchema = z.iso.datetime();

/** Someone or something a record points to, by name. */
export const namedSchema = z.object({ id: idSchema, name: z.string() });

export type Named = z.infer<typeof namedSchema>;

/** Which page of a list, from 1. */
export const pageSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,5}$/)
  .transform(Number)
  .optional();

export const pagedFields = {
  /** How many match, on every page. */
  total: z.int().min(0),
  page: z.int().min(1),
  pages: z.int().min(1),
} as const;
