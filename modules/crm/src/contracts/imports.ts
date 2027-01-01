// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Importing organisations or people from a CSV file (ADR 0025, ADR 0030),
// under `crm.imports.run` with step-up, since it creates party records in
// bulk.
//
// 0. Upload: the CSV file's bytes, scanned and stored as an import file
//    (text/csv only, never an attachment), answering the stored file.
// 1. Start: an uploaded file's `app.file` id, the kind of record, which
//    column holds which field, the system it came from and how its words and
//    dates are read. A worker job reads and checks the file; the route
//    answers 202 with the job.
// 2. Preview: the job's state and its rows, each with errors as a field id
//    and a code, never a value in a problem. A row whose reference a record
//    already holds for that system shows what it would change (ADR 0067); any
//    other row like an existing record carries party's duplicate signals.
//    Rows are checked with party's own organisation and person schemas
//    (import-rows.ts).
// 3. Confirm: creates a party record for each new row, changes each record
//    the file updates, and skips, adds or updates rows like an existing record
//    as staff choose. A record someone has changed since the check is left
//    alone. An import never verifies an identifier, never changes a person's
//    email address, never merges anyone, and never sends.
//
// A cell a spreadsheet would run as a formula is refused here
// (isFormulaCell), so it is never stored; any later CSV export escapes
// every cell as well. Cell values never reach a problem, log or audit value.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute, rawUploadContentType } from '@pixel-scientists/domain/api';
import { fileViewSchema } from '@pixel-scientists/domain/files';
import { dateOrders, importChoiceSchema, meaningOfBlank } from '@pixel-scientists/domain/platform';
import {
  duplicateCandidateSchema,
  partyKinds,
  partyKindSchema,
  type PartyKind,
} from '@pixel-scientists/party/contracts';
import { z } from 'zod';

import { crmMessages, importRowMessages, says } from './messages.ts';
import {
  choice,
  cursorSchema,
  pageQuerySchema,
  personal,
  timestampSchema,
  unique,
} from './schemas.ts';

/** 5 MiB, well under the platform's file limit. */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 5000;
export const IMPORT_MAX_COLUMNS = 50;

/** The fields a column can fill, by kind of record, required ones first. */
export const importFields = {
  organisation: [
    'name',
    'legal_form',
    'address_line1',
    'town',
    'postcode',
    'address_line2',
    'country_code',
    'website',
    'identifier_scheme',
    'identifier',
  ],
  person: ['given_name', 'family_name', 'email', 'phone'],
} as const satisfies Record<PartyKind, readonly string[]>;

export type ImportField = (typeof importFields)[PartyKind][number];

export const importFieldIds = [...importFields.organisation, ...importFields.person] as const;

/** The column that holds the record's id in the system the file came from. */
export const REFERENCE_FIELD = 'reference';

/** One of the funder's own fields, as `own.` and its key. */
export type OwnImportField = `own.${string}`;

const OWN_FIELD = /^own\.[a-z][a-z0-9_]{1,39}$/;

export const isOwnImportField = (field: string): field is OwnImportField => OWN_FIELD.test(field);

export const ownImportField = (key: string): OwnImportField => `own.${key}`;

/** Anything a column can fill: party's fields, the reference and the funder's own fields. */
export type ImportColumnField = ImportField | typeof REFERENCE_FIELD | OwnImportField;

const COLUMN_FIELD = new RegExp(
  `^(?:${[...importFieldIds, REFERENCE_FIELD].join('|')}|own\\.[a-z][a-z0-9_]{1,39})$`,
);

/** Typed as the fields the pattern lets through, which a pattern does not narrow to. */
const importColumnFieldSchema = z
  .string()
  .regex(COLUMN_FIELD, { ...says(crmMessages.importField), abort: true }) as unknown as z.ZodType<
  ImportColumnField,
  ImportColumnField
>;

/** The fields every new record must fill. */
export const requiredImportFields = {
  organisation: ['name', 'legal_form', 'address_line1', 'town', 'postcode'],
  person: ['given_name', 'family_name'],
} as const satisfies { [K in PartyKind]: readonly (typeof importFields)[K][number][] };

export const importRowErrorCodes = Object.keys(importRowMessages) as [
  keyof typeof importRowMessages,
  ...(keyof typeof importRowMessages)[],
];

export type ImportRowErrorCode = (typeof importRowErrorCodes)[number];

export const importStartSchema = z
  .strictObject({
    fileId: idSchema,
    target: choice(partyKinds, crmMessages.partyKind),
    /** The first row names the columns and is not imported. */
    headerRow: z.boolean(),
    mapping: z
      .array(
        z.strictObject({
          /** From 1, as a spreadsheet numbers columns. */
          column: z
            .int()
            .refine(
              (column) => column >= 1 && column <= IMPORT_MAX_COLUMNS,
              says(crmMessages.importColumn),
            ),
          field: importColumnFieldSchema,
        }),
      )
      .min(1)
      .max(IMPORT_MAX_COLUMNS)
      .refine(...unique((item: { field: string }) => item.field))
      .refine(...unique((item: { column: number }) => String(item.column))),
    /** The funder's name for the system the file came from; a reference needs one. */
    sourceId: idSchema.nullable().default(null),
    /** What the file's own words mean, for a field with a list. */
    choices: z.array(importChoiceSchema).max(500).default([]),
    dates: z.enum(dateOrders).default('day_first'),
  })
  .refine(
    ({ target, mapping }) =>
      mapping.every(
        ({ field }) =>
          field === REFERENCE_FIELD ||
          isOwnImportField(field) ||
          (importFields[target] as readonly string[]).includes(field),
      ),
    { ...says(crmMessages.importField), path: ['mapping'] },
  )
  .refine(
    // A file that names its records may hold only what has changed; a new record still needs them all.
    ({ target, mapping, choices }) =>
      mapping.some(({ field }) => field === REFERENCE_FIELD) ||
      requiredImportFields[target].every(
        (field) =>
          mapping.some((item) => item.field === field) ||
          meaningOfBlank(choices, field) !== undefined,
      ),
    { ...says(crmMessages.importRequired), path: ['mapping'] },
  )
  .refine(
    ({ sourceId, mapping }) =>
      sourceId !== null || !mapping.some(({ field }) => field === REFERENCE_FIELD),
    { ...says(crmMessages.importSource), path: ['sourceId'] },
  );

export type ImportStart = z.input<typeof importStartSchema>;
/** A start as the API reads it, with the defaults filled in. */
export type ReadImportStart = z.output<typeof importStartSchema>;

export const importStates = [
  'queued',
  'checking',
  'ready',
  'failed',
  'importing',
  'completed',
] as const;

/** Why a file could not be read; each failure is the whole file's. */
export const importFailures = [
  'file_unreadable',
  'not_csv',
  'too_large',
  'too_many_rows',
  'too_many_columns',
  'no_rows',
] as const;

/** What a confirmed import did, by row. */
export const importResultSchema = z.strictObject({
  created: z.int().nonnegative(),
  changed: z.int().nonnegative(),
  /** Records that matched the file and only gained its reference. */
  linked: z.int().nonnegative(),
  /** Records already the same as the file. */
  same: z.int().nonnegative(),
  /** Left alone because someone changed the record after the check. */
  movedOn: z.int().nonnegative(),
  /** Rows that would have changed a record, left out by staff. */
  leftOut: z.int().nonnegative(),
  skippedDuplicates: z.int().nonnegative(),
  skippedErrors: z.int().nonnegative(),
});

export type ImportResult = z.infer<typeof importResultSchema>;

export const importJobSchema = z.strictObject({
  id: idSchema,
  target: partyKindSchema,
  state: z.enum(importStates),
  failure: z.enum(importFailures).nullable(),
  /** The system the file came from, by the funder's name for it. */
  source: z.string().nullable(),
  /** The names of the funder's own fields the file fills. */
  own: z.array(z.strictObject({ field: importColumnFieldSchema, label: z.string() })),
  rows: z.strictObject({
    total: z.int().nonnegative(),
    /** New records. */
    adds: z.int().nonnegative(),
    /** Records already here that the file would change. */
    changes: z.int().nonnegative(),
    /** Records already here that match the file. */
    same: z.int().nonnegative(),
    /** Rows like a record that does not hold the reference. */
    duplicates: z.int().nonnegative(),
    withErrors: z.int().nonnegative(),
  }),
  /** Set once confirmed. */
  result: importResultSchema.nullable(),
  createdAt: timestampSchema,
  completedAt: timestampSchema.nullable(),
});

export type ImportJob = z.infer<typeof importJobSchema>;

export const importRowErrorSchema = z.strictObject({
  field: importColumnFieldSchema,
  code: z.enum(importRowErrorCodes),
});

export type ImportRowError = z.infer<typeof importRowErrorSchema>;

/** What confirming would do with a row: a likely duplicate waits for a choice. */
export const rowStatuses = ['add', 'change', 'same', 'duplicate', 'error'] as const;

export type ImportRowStatus = (typeof rowStatuses)[number];

/** What a confirmed row came to. `moved_on` is a record someone changed after the check. */
export const rowOutcomes = ['added', 'changed', 'linked', 'left', 'moved_on'] as const;

export type ImportRowOutcome = (typeof rowOutcomes)[number];

/** What a row holds that an import never changes. */
export const importRowNotes = ['email_kept', 'identifier_kept', 'record_changed'] as const;

export type ImportRowNote = (typeof importRowNotes)[number];

export const importRowSchema = z.strictObject({
  /** The row's number in the file, from 1, counting a header row. */
  row: z.int().min(1),
  status: z.enum(rowStatuses),
  values: personal(z.partialRecord(importColumnFieldSchema, z.string())),
  errors: z.array(importRowErrorSchema),
  /** The record that holds the row's reference, or that it was made as. */
  partyId: idSchema.nullable(),
  duplicates: z.array(duplicateCandidateSchema),
  /**
   * What would change on the record, or on the likely duplicate if staff use
   * it, in words. Empty once confirmed: the record's own history has it.
   */
  changes: personal(
    z.array(
      z.strictObject({
        field: importColumnFieldSchema,
        before: z.string(),
        after: z.string(),
        /** When the value was changed by hand, for one no import has written since. */
        changedHereAt: timestampSchema.optional(),
      }),
    ),
  ),
  /** The fields that change, kept once confirmed. */
  changedFields: z.array(importColumnFieldSchema),
  notes: z.array(z.enum(importRowNotes)),
  /** Set once confirmed, for a row that was not refused. */
  outcome: z.enum(rowOutcomes).nullable(),
});

export const importRowsQuerySchema = pageQuerySchema.extend({
  /** Only rows the check put here. */
  status: z.enum(rowStatuses).optional(),
});

/** In file order. `nextCursor` is null on the last page. */
export const importRowPageSchema = z.strictObject({
  rows: z.array(importRowSchema),
  nextCursor: cursorSchema.nullable(),
});

/** Skip the row, add it as a new record, or update the record it looks like. */
export const duplicateRowChoices = ['skip', 'create', 'use'] as const;

export type DuplicateRowChoice = (typeof duplicateRowChoices)[number];

/** Rows with errors are always skipped. A row that would change a record is changed unless it is named with `skip`. */
export const importConfirmSchema = z.strictObject({
  /** For every likely duplicate that `rows` does not name. */
  duplicates: choice(duplicateRowChoices, crmMessages.duplicateChoice),
  rows: z
    .array(
      z.strictObject({
        row: z.int().min(1),
        choice: choice(duplicateRowChoices, crmMessages.duplicateChoice),
      }),
    )
    .max(IMPORT_MAX_ROWS)
    .refine(...unique((item: { row: number }) => String(item.row)))
    .default([]),
});

export type ImportConfirm = z.input<typeof importConfirmSchema>;
/** A confirmation as the API reads it, with the defaults filled in. */
export type ReadImportConfirm = z.output<typeof importConfirmSchema>;

const run = {
  audience: 'console',
  module: 'crm',
  permission: 'crm.imports.run',
  scope: 'tenant',
} as const;

const job = { params: z.strictObject({ importId: idSchema }) } as const;

export const uploadImportFile = defineRoute({
  ...run,
  stepUp: true,
  method: 'POST',
  idempotent: true,
  path: '/console/crm/import-files',
  summary: 'Upload a CSV file to import records from, scanned before it is stored',
  body: { raw: [rawUploadContentType], maxBytes: IMPORT_MAX_BYTES },
  responses: { 201: fileViewSchema },
});

export const startImport = defineRoute({
  ...run,
  stepUp: true,
  method: 'POST',
  idempotent: true,
  path: '/console/crm/imports',
  summary: 'Start importing organisations or people from an uploaded CSV file',
  body: importStartSchema,
  responses: { 202: importJobSchema },
});

export const getImport = defineRoute({
  ...run,
  ...job,
  method: 'GET',
  path: '/console/crm/imports/:importId',
  summary: "Read an import's state and row counts",
  responses: { 200: importJobSchema },
});

export const listImportRows = defineRoute({
  ...run,
  ...job,
  method: 'GET',
  path: '/console/crm/imports/:importId/rows',
  summary: "Read an import's rows with their errors, changes and possible duplicates",
  query: importRowsQuerySchema,
  responses: { 200: importRowPageSchema },
});

export const confirmImport = defineRoute({
  ...run,
  ...job,
  stepUp: true,
  method: 'POST',
  idempotent: true,
  path: '/console/crm/imports/:importId/confirmation',
  summary: 'Add and update records from the rows of a checked import',
  body: importConfirmSchema,
  responses: { 200: importResultSchema },
});

export const importRoutes = {
  uploadImportFile,
  startImport,
  getImport,
  listImportRows,
  confirmImport,
} as const;
