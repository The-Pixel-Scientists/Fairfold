// SPDX-License-Identifier: AGPL-3.0-or-later

import { hasChanged } from './useOpened.ts';

/**
 * For a save with no form, such as a tick or a button on a row. It is sent
 * with the time the list was read, and is refused where somebody has changed
 * the record since (ADR 0089). The list is then read again, so that the
 * person sees what is there beside the message, and the next press is made
 * from that.
 */
export async function orReadAgain<T>(save: Promise<T>, read: () => Promise<unknown>): Promise<T> {
  try {
    return await save;
  } catch (error) {
    // The message matters more than a list that could not be read.
    if (hasChanged(error)) await read().catch(() => undefined);
    throw error;
  }
}
