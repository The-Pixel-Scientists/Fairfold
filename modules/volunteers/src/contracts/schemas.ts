// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Building blocks for the volunteers module's schemas. Text is trimmed and free of
// characters that hide or reorder it; Postgres also refuses NUL. A checked
// list refuses a value with its own catalogue message, which a plain enum
// cannot carry through messageForIssue().

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { volunteersMessages, says, type VolunteersMessage } from './messages.ts';

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
/** The same, except a line break. */
const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** One line, which may be left empty. */
export function optionalLine(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .refine((value) => !HIDDEN.test(value), says(volunteersMessages.hiddenCharacters));
}

/** One line, such as a name, which may not be empty. */
export function line(max: number, empty: VolunteersMessage) {
  return optionalLine(max).refine((value) => value !== '', says(empty));
}

/** Paragraphs, with line breaks stored as `\n`. Empty means none. */
export function paragraphs(max: number) {
  return z
    .string()
    .overwrite((value) => value.replace(/\r\n?/g, '\n'))
    .trim()
    .max(max)
    .refine((value) => !HIDDEN_IN_TEXT.test(value), says(volunteersMessages.hiddenCharactersText));
}

/**
 * A value from a checked list in a request. Refused with `message`; the
 * OpenAPI document still lists the values.
 */
export function choice<const T extends readonly [string, ...string[]]>(
  values: T,
  message: VolunteersMessage,
) {
  const allowed: readonly string[] = values;
  // nosemgrep: tps-contracts-meta-claims-no-checks -- the enum lists exactly the values the z.enum(values) pipe below checks, for the OpenAPI document; refine() gives the catalogue message first (ADR 0004)
  return z
    .string()
    .refine((value) => allowed.includes(value), { ...says(message), abort: true })
    .meta({ enum: [...values] })
    .pipe(z.enum(values));
}

/** Opaque to the apps: a page's `nextCursor`, sent back to read the next page. */
export const cursorSchema = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);

export const timestampSchema = z.iso.datetime();

/** A whole number of people, places or things. */
export const countSchema = z.int().min(0);

export const daySchema = z.iso.date();

/** An amount of money: whole minor units, such as pence, and never a fraction. */
export const amountMinorSchema = z.int().min(0).max(100_000_000_000);

/** A page of a list, and the cursor that reads the next one. */
export const pageOf = <T extends z.ZodType>(name: T) =>
  z.object({ items: z.array(name), total: countSchema, nextCursor: cursorSchema.nullable() });

/** A record named in another: its id and what to call it. */
export const namedSchema = z.object({ id: idSchema, name: z.string() });

export type Named = z.infer<typeof namedSchema>;
