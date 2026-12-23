// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The API names a field by its path in the request, and the page by the id
// of its control. `naming` renames the fields of a problem an action throws.

import { ProblemError } from '@pixel-scientists/domain/api';
import { messages } from '@pixel-scientists/domain/platform';

export function naming(rename: (field: string) => string, action: () => Promise<void>) {
  return async () => {
    try {
      await action();
    } catch (error) {
      if (!(error instanceof ProblemError) || error.errors.length === 0) throw error;
      throw new ProblemError(error.status, error.detail, {
        ...(error.requestId === null ? {} : { requestId: error.requestId }),
        errors: error.errors.map(({ field, message }) => ({ field: rename(field), message })),
      });
    }
  };
}

/** The field a problem names, less `body.` and anything inside it: `body.audience.id` is `audience`. */
export function topField(field: string): string {
  return field.replace(/^body\./, '').split('.')[0] ?? field;
}

/** What a page finds wrong before it asks the API, said beside the box it is about. */
export function refuseFields(errors: readonly Readonly<{ field: string; message: string }>[]) {
  if (errors.length > 0) {
    throw new ProblemError(400, messages.fixFields, { errors: [...errors] });
  }
}

/** A choice that must be made: the value, or a refusal beside its box. */
export function chosen(field: string, value: string, message: string): string {
  if (value === '') refuseFields([{ field, message }]);
  return value;
}

/** The box a refusal deep in a request is about: `body.stages.0.name` is `stages-0-name`. */
export const pathField = (field: string): string =>
  field.replace(/^body\./, '').replaceAll('.', '-');
