// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Building blocks for Case Management's schemas. Text is trimmed and free of
// characters that hide or reorder it; Postgres also refuses NUL.

import { z } from 'zod';

import { caseMessages, says, type CaseMessage } from './messages.ts';

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
/** The same, except a line break. */
const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** One line, which may be empty. */
export function optionalLine(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .refine((value) => !HIDDEN.test(value), says(caseMessages.hiddenCharacters));
}

/** One line, such as a name, which may not be empty. */
export function line(max: number, empty: CaseMessage) {
  return optionalLine(max).refine((value) => value !== '', says(empty));
}

/** Paragraphs, with line breaks stored as `\n`. Empty means none. */
export function paragraphs(max: number) {
  return z
    .string()
    .overwrite((value) => value.replace(/\r\n?/g, '\n'))
    .trim()
    .max(max)
    .refine((value) => !HIDDEN_IN_TEXT.test(value), says(caseMessages.hiddenCharactersText));
}

/** Paragraphs that may not be empty. */
export function text(max: number, empty: CaseMessage) {
  return paragraphs(max).refine((value) => value !== '', says(empty));
}

/** A whole number from `min` to `max`, refused with `message`. */
export function whole(min: number, max: number, message: CaseMessage) {
  return z
    .number()
    .refine((value) => Number.isInteger(value) && value >= min && value <= max, says(message));
}

/**
 * A text that `schema` accepts, such as a day, refused with `message`. A
 * schema's own check would be put in general words (messageForIssue()), so
 * the question's words come first.
 */
function asked<T extends z.ZodType<string, string>>(schema: T, message: CaseMessage) {
  return z
    .string()
    .refine((value) => schema.safeParse(value).success, { ...says(message), abort: true })
    .pipe(schema);
}

/** A choice from a list, refused with `message`. */
export function choice<const T extends readonly [string, ...string[]]>(
  values: T,
  message: CaseMessage,
) {
  return asked(z.enum(values), message);
}

/** An item of one of the organisation's own lists. Its label may change; its code never does. */
export const codeSchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

/** A code a form asks for. */
export const chosen = (message: CaseMessage) => asked(codeSchema, message);

/** Something else a form asks someone to pick, by its id. */
export const picked = (message: CaseMessage) => asked(z.uuid(), message);

/** Opaque to the apps: a page's `nextCursor`, sent back to read the next page. */
export const cursorSchema = z.string().regex(/^[A-Za-z0-9_-]{1,300}$/);

export const dateSchema = z.iso.date();

/** A day a form asks for. */
export const day = (message: CaseMessage) => asked(dateSchema, message);

export const timestampSchema = z.iso.datetime();

/** A day and time a form asks for. */
export const moment = (message: CaseMessage) => asked(timestampSchema, message);

/** A member or a team, with a null name where a member's record holds none. */
export const personSchema = z.strictObject({ id: z.uuid(), name: z.string().nullable() });

export type Person = z.infer<typeof personSchema>;
