// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Lists in the console (issue 174): every register a member works through
// can be searched, filtered, sorted, paged and downloaded as CSV the same
// way. The console builds the CSV from the rows the member already sees, so
// a download never shows more than the page did; before the file is saved
// it records the download (`app.list_download`, migration 0242), so the
// audit log says who took which list, how many rows and with which filters.
//
// A list's key names the register, such as `progress_reports`. Filters are
// recorded as `key=value` pairs of the options chosen, never search text,
// which may be a person's name.

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';
import { idSchema } from '../id.ts';
import { wallClock } from './formats.ts';
import { todayIn } from './today.ts';

/** Names a register, such as `payees` or `progress_reports`. */
export const listKeySchema = z.string().regex(/^[a-z][a-z0-9_]{1,47}$/);

/** A chosen filter as `key=value`: a filter key and one option's value. */
export const listFilterSchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}=[A-Za-z0-9_:.-]{1,80}$/);

/**
 * A chosen filter as a download records it. An option whose value is the
 * organisation's own words, such as a group's name, is recorded only as
 * chosen (`group=one`): the words may not fit, and are not the record's to keep.
 */
export function recordedFilter(key: string, value: string): string {
  const filter = `${key}=${value}`;
  return listFilterSchema.safeParse(filter).success ? filter : `${key}=one`;
}

/** The most filters one download records. */
export const MAX_LIST_FILTERS = 12;

/** The most rows one CSV download from a list may hold. */
export const MAX_LIST_DOWNLOAD_ROWS = 100_000;

export const listDownloadSchema = z.strictObject({
  list: listKeySchema,
  rows: z.int().min(0).max(MAX_LIST_DOWNLOAD_ROWS),
  filters: z.array(listFilterSchema).max(MAX_LIST_FILTERS),
  searched: z.boolean(),
});

export type ListDownload = z.infer<typeof listDownloadSchema>;

export const recordListDownload = defineRoute({
  audience: 'console',
  module: 'platform',
  permission: 'platform.lists.download',
  scope: 'tenant',
  method: 'POST',
  path: '/console/list-downloads',
  summary: 'Record that the member is downloading a list as CSV, before the file is saved',
  body: listDownloadSchema,
  responses: { 200: z.strictObject({ id: idSchema }) },
});

// CSV as a spreadsheet opens it safely (RFC 4180). A cell that starts with a
// character a spreadsheet reads as a formula (after any leading spaces) gets
// a single quote in front, so it shows as text. A negative number is not a
// formula and is written plain, so a refund or an overspend still adds up in
// a spreadsheet: that is a number given as a number, or text that is only a
// minus sign, digits and at most one decimal point, such as `-12.50`. A cell
// with a comma, quote, CR or LF is quoted, with each quote doubled.

export type CsvCell = string | number | boolean | null | undefined;

/** `=`, `+`, `-`, `@`, tab and CR, and the full-width forms of the four signs. */
const FORMULA_START = /^ *[=+\-@\t\r＝＋－＠]/u;
const NEEDS_QUOTES = /[",\r\n]/;

/** Only a minus sign, digits and at most one decimal point: nothing a spreadsheet can run. */
const NEGATIVE_NUMBER = /^-\d+(?:\.\d+)?$/;

export function csvCell(cell: CsvCell): string {
  if (cell === null || cell === undefined) return '';
  const text = String(cell);
  const plain = typeof cell === 'number' ? Number.isFinite(cell) : NEGATIVE_NUMBER.test(text);
  const safe = !plain && FORMULA_START.test(text) ? `'${text}` : text;
  return NEEDS_QUOTES.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/**
 * The day of a moment where the organisation is, as `YYYY-MM-DD`, for a cell
 * or a file's name: the day the screen shows, which is not always the day in
 * UTC. Nothing for a moment that cannot be read.
 */
export function csvDay(moment: string | Date, timeZone: string): string {
  const at = new Date(moment);
  return Number.isNaN(at.getTime()) ? '' : todayIn(timeZone, at);
}

/**
 * A moment where the organisation is, as `YYYY-MM-DD HH:MM`, which a
 * spreadsheet reads as a date and time and sorts. A moment in UTC with its
 * `T` and `Z` stays text there, and is an hour behind the screen all summer.
 * Nothing for a moment that cannot be read.
 */
export function csvMoment(moment: string | Date, timeZone: string): string {
  const at = new Date(moment);
  if (Number.isNaN(at.getTime())) return '';
  return wallClock(at, timeZone).slice(0, 16).replace('T', ' ');
}

/** A byte order mark first so Excel reads UTF-8, then CRLF lines. */
export const CSV_BYTE_ORDER_MARK = '﻿';

/** One CSV line with its CRLF. */
export const csvLine = (row: readonly CsvCell[]): string => `${row.map(csvCell).join(',')}\r\n`;

/** A whole CSV file. Every row must be as wide as the heading. */
export function csvText(heading: readonly CsvCell[], rows: Iterable<readonly CsvCell[]>): string {
  let text = CSV_BYTE_ORDER_MARK + csvLine(heading);
  for (const row of rows) {
    if (row.length !== heading.length) throw new Error('A CSV row is not as wide as its heading.');
    text += csvLine(row);
  }
  return text;
}
