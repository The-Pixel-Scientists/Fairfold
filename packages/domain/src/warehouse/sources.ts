// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sources of figures (ADR 0130): the way back from a funder's own warehouse.
// A feed (feeds.ts) keeps the warehouse up to date; its analysts work
// something out there and leave it in a table or view beside what the feed
// sent; a source names that table, and Fairfold reads it on a schedule with
// the feed's credential and shows each figure on the record it is about.
//
// After a read, what Fairfold shows is what the table says: a record with no
// row has no figures. A table that is empty is taken for one being rebuilt,
// so the read fails and the figures already here stay.
//
// `platform.warehouse_feeds.manage` sets sources up, as it does feeds.

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';
import { idSchema } from '../id.ts';
import {
  figureRecords,
  figureSchema,
  figureTones,
  figureTypes,
  type FigureRecord,
  type FigureType,
} from '../platform/figures.ts';
import { customFieldKeySchema } from '../platform/fields.ts';
import { inOurWords } from '../platform/messages.ts';

/** The most sources one funder keeps, archived ones aside. */
export const MAX_SOURCES = 10;
export const MAX_FIGURES = 20;
export const MAX_FIGURE_CHOICES = 20;
/** The most rows a table may have. */
export const MAX_SOURCE_ROWS = 50_000;

/** `paused` is read only when somebody asks. */
export const sourceSchedules = ['hourly', 'daily', 'paused'] as const;
export type SourceSchedule = (typeof sourceSchedules)[number];

/** The name of a table, view or column in the funder's warehouse; `what` says which, for the message. */
const warehouseName = (what: string) =>
  z
    .string()
    .trim()
    .refine(
      (name) => /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(name),
      inOurWords(
        `Enter the name of the ${what}: up to 63 letters, digits and underscores, not starting with a digit.`,
      ),
    );

const plainLine = (max: number, message: string) =>
  z
    .string()
    .trim()
    .refine((text) => text.length <= max && !/[\p{Cc}\p{Cf}]/u.test(text), inOurWords(message));

const named = (max: number, message: string) =>
  plainLine(max, message).refine((text) => text.length > 0, inOurWords(message));

const lower = (text: string) => text.toLowerCase();
const repeats = (names: readonly string[]) => new Set(names.map(lower)).size !== names.length;

export const figureInputSchema = z
  .strictObject({
    column: warehouseName('column to bring back'),
    label: named(60, 'Enter what to call the figure, in up to 60 characters.'),
    help: plainLine(200, 'Use 200 characters or fewer.'),
    type: z.enum(Object.keys(figureTypes) as [FigureType, ...FigureType[]]),
    options: z
      .array(
        z.strictObject({
          label: named(60, 'Enter this choice, in up to 60 characters.'),
          tone: z.enum(figureTones).nullable(),
        }),
      )
      .max(MAX_FIGURE_CHOICES),
  })
  .refine(({ type, options }) => type !== 'select' || options.length >= 2, {
    ...inOurWords('List at least two choices, as your table writes them.'),
    path: ['options'],
  })
  .refine(({ type, options }) => type === 'select' || options.length === 0, {
    ...inOurWords('Only a list has choices.'),
    path: ['options'],
  })
  .refine(
    ({ options }) => !repeats(options.map(({ label }) => label).filter((label) => label !== '')),
    {
      ...inOurWords('List each choice once.'),
      path: ['options'],
    },
  );

export type FigureInput = z.input<typeof figureInputSchema>;

const setUp = {
  name: named(60, 'Enter a name for the source, in up to 60 characters.'),
  table: warehouseName('table or view'),
  /** The column that holds Fairfold's id for the record: `organisation_id` or `application_id`. */
  idColumn: warehouseName('id column'),
  /** The column that says what day a row's figures are for, if there is one. */
  dateColumn: warehouseName('date column').nullable(),
  figures: z
    .array(figureInputSchema)
    .min(1, inOurWords('Add at least one figure.'))
    .max(MAX_FIGURES)
    .refine(
      (figures) => !repeats(figures.map(({ column }) => column)),
      inOurWords('Bring each column back once.'),
    ),
  schedule: z.enum(sourceSchedules),
};

export const createSourceSchema = z.strictObject({
  ...setUp,
  feedId: idSchema,
  record: z.enum(Object.keys(figureRecords) as [FigureRecord, ...FigureRecord[]]),
});

export type CreateSource = z.infer<typeof createSourceSchema>;

/** A change. A source keeps its feed and what its rows are about. */
export const changeSourceSchema = z.strictObject(setUp);

export type ChangeSource = z.infer<typeof changeSourceSchema>;

/** Why a read failed, each with words a funder can act on (sourceProblemMessages). */
export const sourceProblems = [
  'no_secret',
  'no_hosting_identity',
  'address_refused',
  'host_not_allowed',
  'unreachable',
  'tls_failed',
  'signed_out',
  'not_allowed',
  'not_found',
  'no_table',
  'no_column',
  'empty',
  'no_match',
  'too_many',
  'target_failed',
  'archived',
  'internal',
] as const;
export type SourceProblem = (typeof sourceProblems)[number];

export const sourceProblemMessages: Readonly<Record<SourceProblem, string>> = {
  no_secret:
    'This server can no longer open the feed’s saved credential. Change the feed and enter the key or password again.',
  no_hosting_identity:
    'This server does not let feeds use its own Google Cloud identity. Give the feed a service account key instead.',
  address_refused:
    'The feed’s host is on a private network, which this server does not reach. Use a public address.',
  host_not_allowed:
    'This server only connects to hosts its operator has listed, and the feed’s is not on the list. Ask them to add it.',
  unreachable:
    'The warehouse could not be reached. Check the feed’s host and port, then try again.',
  tls_failed:
    'The warehouse’s certificate could not be checked. It must be valid for the feed’s host name.',
  signed_out: 'The warehouse refused the feed’s credential. Check its key or password.',
  not_allowed: 'The feed’s credential works but may not read that table. Give it the right to.',
  not_found: 'The feed’s project, dataset, database or schema was not found. Check its names.',
  no_table:
    'There is no table or view of that name beside the feed’s tables. Check the name, capital letters included.',
  no_column:
    'The table does not have one of the columns. Check their names, capital letters included.',
  empty:
    'The table had no rows, as it can while it is being rebuilt. The figures already here have been kept.',
  no_match:
    'None of the rows is about a record here. Check that the id column holds Fairfold’s own ids, as the feed sent them. The figures already here have been kept.',
  too_many: `The table has more than ${String(MAX_SOURCE_ROWS / 1000)},000 rows. Give it one row for each record.`,
  target_failed: 'The warehouse reported an error. Try again later.',
  archived: 'The source or its feed was archived before this read started, so nothing was read.',
  internal: 'Something went wrong in Fairfold. Try again later.',
};

export const sourceReadReasons = ['schedule', 'manual', 'changed'] as const;
export const sourceReadStatuses = ['waiting', 'succeeded', 'failed'] as const;

/** Rows and values a read could not use, by why. */
export const leftOutSchema = z.strictObject({
  /** Rows whose id is no organisation or submitted application here. */
  unknown: z.int().min(0),
  /** Rows about an application a person made for themselves, which figures are never kept for. */
  person: z.int().min(0),
  /** Records with more than one row, so none of them was used. */
  repeated: z.int().min(0),
  /** Rows whose date is not a date, whose figures are kept without one. */
  dates: z.int().min(0),
  /** By figure key, cells that were not of the figure's kind. */
  values: z.record(customFieldKeySchema, z.int().min(1)),
});

export type LeftOut = z.infer<typeof leftOutSchema>;

export const sourceReadSchema = z.strictObject({
  id: idSchema,
  reason: z.enum(sourceReadReasons),
  status: z.enum(sourceReadStatuses),
  requestedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  /** What a read that worked found, or null. */
  found: z
    .strictObject({
      rows: z.int().min(0),
      /** Records that now have figures from this source. */
      records: z.int().min(0),
      /** Records whose figures are not what they were, those that lost them included. */
      changed: z.int().min(0),
      leftOut: leftOutSchema,
    })
    .nullable(),
  problem: z.enum(sourceProblems).nullable(),
});

export type SourceRead = z.infer<typeof sourceReadSchema>;

export const warehouseSourceSchema = z.strictObject({
  id: idSchema,
  feedId: idSchema,
  name: z.string(),
  record: z.enum(['organisation', 'grant']),
  table: z.string(),
  idColumn: z.string(),
  dateColumn: z.string().nullable(),
  figures: z.array(figureSchema),
  schedule: z.enum(sourceSchedules),
  archived: z.boolean(),
  lastRead: sourceReadSchema.nullable(),
  /** When figures last came back. */
  lastWorked: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
});

export type WarehouseSource = z.infer<typeof warehouseSourceSchema>;

export const sourceMessages = {
  full: `A funder can keep ${String(MAX_SOURCES)} sources. Archive one you no longer use first.`,
  noFeed: 'Choose one of your feeds that is not archived.',
  archived: 'This source is archived.',
  waiting: 'This source has a read waiting already.',
} as const;

const manage = {
  audience: 'console',
  module: 'platform',
  permission: 'platform.warehouse_feeds.manage',
  scope: 'tenant',
} as const;

const params = z.strictObject({ sourceId: idSchema });

export const listWarehouseSources = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/warehouse/sources',
  summary: "List the tables in the funder's warehouse that figures come back from",
  responses: { 200: z.strictObject({ sources: z.array(warehouseSourceSchema) }) },
});

export const createWarehouseSource = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  stepUp: true,
  path: '/console/warehouse/sources',
  summary: "Bring figures back from a table in the funder's warehouse",
  body: createSourceSchema,
  responses: { 201: warehouseSourceSchema },
});

export const changeWarehouseSource = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  stepUp: true,
  path: '/console/warehouse/sources/:sourceId',
  summary: "Change a source's name, table, figures or schedule, and read it again",
  params,
  body: changeSourceSchema,
  responses: { 200: warehouseSourceSchema },
});

export const archiveWarehouseSource = defineRoute({
  ...manage,
  method: 'POST',
  stepUp: true,
  path: '/console/warehouse/sources/:sourceId/archive',
  summary: 'Archive a source: it is read no more, and its figures come off every record',
  params,
  responses: { 200: warehouseSourceSchema },
});

export const readWarehouseSource = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/warehouse/sources/:sourceId/reads',
  summary: 'Read the table now, without waiting for the schedule',
  params,
  responses: { 202: sourceReadSchema },
});

export const listWarehouseSourceReads = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/warehouse/sources/:sourceId/reads',
  summary: "A source's last 50 reads, newest first",
  params,
  responses: { 200: z.strictObject({ reads: z.array(sourceReadSchema) }) },
});

export const warehouseSourceRoutes = {
  listWarehouseSources,
  createWarehouseSource,
  changeWarehouseSource,
  archiveWarehouseSource,
  readWarehouseSource,
  listWarehouseSourceReads,
} as const;
