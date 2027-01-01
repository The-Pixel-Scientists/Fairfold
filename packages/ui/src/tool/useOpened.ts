// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tells someone that the record they are changing was changed by somebody
// else while their form was open (ADR 0089). A form remembers when the copy
// it was filled from was last changed, and sends that with the save. If the
// record has changed since, the API saves nothing and says so. What was typed
// stays in the form, and saving again replaces what is there.

import { ProblemError, staleProblem } from '@pixel-scientists/domain/api';
import { useRef } from 'react';

/** For call(), as its third argument. */
export interface OpenedAt {
  readonly openedAt?: string;
}

/** Whether a save was refused because the record has changed since it was opened. */
export const hasChanged = (error: unknown): boolean =>
  error instanceof ProblemError && error.type === staleProblem.type;

const optionsFor = (updatedAt: unknown): OpenedAt =>
  typeof updatedAt === 'string' ? { openedAt: updatedAt } : {};

/**
 * Give it the record the form was filled from, as it was when the form
 * opened, or null for a new one. It answers a function that runs the save:
 * `await opened((options) => call(updateFund, { params, body }, options))`.
 */
export function useOpened(record: { readonly updatedAt: string | null } | null | undefined) {
  // useRef() keeps its first value: the copy the form holds, not what is read later.
  const copy = useRef(optionsFor(record?.updatedAt));
  async function save<T>(send: (options: OpenedAt) => Promise<T>): Promise<T> {
    try {
      const saved = await send(copy.current);
      // A form that stays open goes on from what it has just saved.
      copy.current = optionsFor((saved as { updatedAt?: unknown } | undefined)?.updatedAt);
      return saved;
    } catch (error) {
      // They have been told, so the next save is theirs to make.
      if (hasChanged(error)) copy.current = {};
      throw error;
    }
  }
  /** For a page that stays while its form opens and closes: the form is filled from this copy now. */
  save.again = (from: { readonly updatedAt: string | null }) => {
    copy.current = optionsFor(from.updatedAt);
  };
  return save;
}
