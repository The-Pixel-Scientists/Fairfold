// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Building blocks for the Field App's schemas. Text is trimmed and free of
// characters that hide or reorder it; Postgres also refuses NUL.

import { z } from 'zod';

import { fieldMessages, says, type FieldMessage } from './messages.ts';

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
/** The same, except a line break. */
const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** One line, such as a name, which may not be empty. */
export function line(max: number, empty: FieldMessage) {
  return z
    .string()
    .trim()
    .max(max)
    .refine((value) => !HIDDEN.test(value), says(fieldMessages.hiddenCharacters))
    .refine((value) => value !== '', says(empty));
}

/** Paragraphs, with line breaks stored as `\n`. Empty means none. */
export function paragraphs(max: number) {
  return z
    .string()
    .overwrite((value) => value.replace(/\r\n?/g, '\n'))
    .trim()
    .max(max)
    .refine((value) => !HIDDEN_IN_TEXT.test(value), says(fieldMessages.hiddenCharactersText));
}

/** A whole number from `min` to `max`, refused with `message`. */
export function whole(min: number, max: number, message: FieldMessage) {
  return z
    .number()
    .refine((value) => Number.isInteger(value) && value >= min && value <= max, says(message));
}

/** A list in which `key` gives each item once. */
export function unique<T>(key: (item: T) => string) {
  return [
    (items: T[]) => new Set(items.map(key)).size === items.length,
    says(fieldMessages.listedOnce),
  ] as const;
}

/** Opaque to the apps: a page's `nextCursor`, sent back to read the next page. */
export const cursorSchema = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);

export const dateSchema = z.iso.date();

export const timestampSchema = z.iso.datetime();
