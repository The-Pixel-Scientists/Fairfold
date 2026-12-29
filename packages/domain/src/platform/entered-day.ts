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
 * The first day any request may ask to keep, in any field at all (the API
 * holds every route to it, apps/api/src/request-days.ts). A year below 1000
 * is a year typed short. It is this early so that a day long ago, such as
 * when a charity was founded, is still taken, and there is no last day,
 * since 31 December 2999 is how some records say "for ever". A field that
 * should take nothing so far off uses `enteredDay`.
 */
export const EARLIEST_ANY_DAY = '1000-01-01';

/** The first day a filter may name: the first the database can read. There is no year 0. */
export const EARLIEST_FILTER_DAY = '0001-01-01';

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
