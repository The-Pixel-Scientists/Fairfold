// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Building blocks for connect's schemas. A name is trimmed and free of
// characters that hide or reorder it; Postgres also refuses NUL.

import { z } from 'zod';

import { connectMessages, says, type ConnectMessage } from './messages.ts';

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** One line, such as a name, which may not be empty. */
export function line(max: number, empty: ConnectMessage) {
  return z
    .string()
    .trim()
    .max(max)
    .refine((value) => !HIDDEN.test(value), says(connectMessages.hiddenCharacters))
    .refine((value) => value !== '', says(empty));
}

const HIDDEN_BUT_LINES = /(?![\n\t])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** A few sentences, on as many lines as they take. */
export function paragraph(max: number, message: ConnectMessage) {
  return z
    .string()
    .trim()
    .transform((value) => value.replaceAll('\r\n', '\n'))
    .pipe(
      z
        .string()
        .refine(
          (value) => value !== '' && value.length <= max && !HIDDEN_BUT_LINES.test(value),
          says(message),
        ),
    );
}

/**
 * A value from a checked list in a request. Refused with `message`; the
 * OpenAPI document still lists the values.
 */
export function choice<const T extends readonly [string, ...string[]]>(
  values: T,
  message: ConnectMessage,
) {
  const allowed: readonly string[] = values;
  // nosemgrep: tps-contracts-meta-claims-no-checks -- the enum lists exactly the values the z.enum(values) pipe below checks, for the OpenAPI document; refine() gives the catalogue message first (ADR 0004)
  return z
    .string()
    .refine((value) => allowed.includes(value), { ...says(message), abort: true })
    .meta({ enum: [...values] })
    .pipe(z.enum(values));
}

/** A list in which each item appears once. */
export const listedOnce = [
  (items: readonly string[]) => new Set(items).size === items.length,
  says(connectMessages.listedOnce),
] as const;

/** Opaque to the apps: a page's `nextCursor`, sent back to read the next page. */
export const cursorSchema = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);

export const timestampSchema = z.iso.datetime();
