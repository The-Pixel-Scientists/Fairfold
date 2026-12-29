// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A day somebody enters. A browser's date box takes a year typed as 26 and
// gives the year 26, and the database keeps it unless a column says
// otherwise, or refuses it in a way nobody can read. Nothing a funder
// records happened then, so a day outside 1900 to 2200 is refused in the
// same words as a day that is no date at all. A schema for an answer keeps
// `z.iso.date()`: whatever is already stored must still be read.

import { z } from 'zod';

import { inOurWords, messages } from './messages.ts';

/** The first and last day anybody may enter, which every date column takes. */
export const EARLIEST_DAY = '1900-01-01';
export const LATEST_DAY = '2200-12-31';

/**
 * A day from `earliest` to the end of 2200, refused in `error`'s words: a
 * text from the source, never a value that was sent. Give a later `earliest`
 * where the column that keeps the day has one.
 */
export function enteredDay(error: string = messages.enterValidDate, earliest = EARLIEST_DAY) {
  // A day that is no date is refused once, not once for each check.
  return z.iso
    .date({ ...inOurWords(error), abort: true })
    .refine((value) => value >= earliest && value <= LATEST_DAY, inOurWords(error));
}
