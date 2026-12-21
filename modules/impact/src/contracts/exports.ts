// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A framework's results and its roll-up as CSV files (#296), for a board
// paper, a trustee report or the funder's own spreadsheet. The server builds
// each file, so it holds every row the filters match up to MAX_EXPORT_ROWS,
// never only the page a member has scrolled to. Each export is recorded as a
// read of the framework: the event holds the framework's id and nothing of
// what the file says. Figures are plain numbers, money in pounds, with the
// unit in its own column, so a spreadsheet can add them up.
// docs/admin/impact-exports.md documents every column.

import { z } from 'zod';

import { resultQuerySchema } from './results.ts';

/** The most results one file holds; past it the file says it stopped short. */
export const MAX_EXPORT_ROWS = 20_000;

/** The results the framework page's results section shows: all, one indicator or one programme. */
export const resultExportQuerySchema = resultQuerySchema.omit({ cursor: true });

export type ResultExportQuery = z.infer<typeof resultExportQuerySchema>;

export const csvExportSchema = z.object({
  filename: z.string(),
  csv: z.string(),
  /** The rows the file holds, not counting its heading. */
  rows: z.int().min(0),
  /** More rows matched than the file holds. */
  truncated: z.boolean(),
});

export type CsvExport = z.infer<typeof csvExportSchema>;

/** The results file's columns, in order. */
export const resultExportColumns = [
  'Outcome',
  'Indicator',
  'Unit',
  'Programme',
  'Grant',
  'Period start',
  'Period end',
  'Value',
  'Source',
  'Note',
  'Evidence files',
  'Recorded',
  'Last changed',
] as const;

/** The roll-up file's columns, in order. */
export const rollupExportColumns = [
  'Outcome',
  'Indicator',
  'Unit',
  'How results combine',
  'Programme',
  'Combined figure',
  'Target',
  'Baseline',
  'Grants reporting',
  'Results',
] as const;
