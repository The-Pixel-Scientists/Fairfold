// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Between a form's boxes and the API's fields. The contract's own checks run
// when the request is made; what is here is for boxes the request never
// carries as they were typed.

import { ProblemError } from '@pixel-scientists/domain/api';
import { messages } from '@pixel-scientists/domain/platform';
import type { FieldProblem } from '@pixel-scientists/domain/platform';

/** Stops a save with these problems, as call() does for input it refuses. Does nothing when there are none. */
export function refuse(problems: readonly FieldProblem[]): void {
  if (problems.length > 0) throw new ProblemError(400, messages.fixFields, { errors: problems });
}

/** Renames the fields of a problem `action` throws, from the request's paths to the page's control ids. */
export function naming<Args extends readonly unknown[]>(
  rename: (field: string) => string,
  action: (...args: Args) => Promise<void>,
) {
  return async (...args: Args) => {
    try {
      await action(...args);
    } catch (error) {
      if (!(error instanceof ProblemError) || error.errors.length === 0) throw error;
      throw new ProblemError(error.status, error.detail, {
        ...(error.requestId === null ? {} : { requestId: error.requestId }),
        errors: error.errors.map(({ field, message }) => ({ field: rename(field), message })),
      });
    }
  };
}

/** The field a problem names, less `body.` and anything inside it: `body.client.email` is `client`. */
export const topField = (field: string): string =>
  field.replace(/^body\./, '').split('.')[0] ?? field;

/** The last part of a field's path: `body.client.email` is `email`. */
export const lastField = (field: string): string => field.split('.').at(-1) ?? field;

/** A box for a whole number as a number, or null when it is empty. Anything else is NaN, which the contract refuses by name. */
export function wholeOrNull(typed: string): number | null {
  const text = typed.trim();
  if (text === '') return null;
  return /^\d{1,6}$/.test(text) ? Number(text) : Number.NaN;
}
