// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Loading grants history from another system (#215, migration 0292).
//
// A funder exports each record type from its earlier system as a CSV file:
// applications with their outcomes, or payments made. An import names the
// file's columns for Fairfold's fields (the mapping, kept so the next file
// can reuse it). The browser reads the file and sends its rows in pages:
// first to be checked, which reports every problem by row and changes
// nothing else (the dry run), then to be loaded. A loaded row is never
// loaded again and a page can be sent again at will, so a file of any length
// stops and carries on. A later file may repeat what an earlier one loaded:
// those rows are known by their reference and left alone, one that now says
// something different is refused, and a decision made since is added. Only row numbers, source references and problem
// codes are kept; the file itself stays with the person loading it.
//
// An application row becomes a submitted (or withdrawn) application on a
// read-only legacy form version of its round, made from the answer columns,
// with its decision released on the day the file gives. A payment row is
// kept against the application whose source reference it names.
//
// `grants.history.load` runs imports; nothing here is for applicants.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';
import { formatNumber } from '@pixel-scientists/domain/platform';

import { dateOrders } from './values.ts';

/** The most rows one page carries. */
export const HISTORY_PAGE = 200;

/** The most bytes one page of rows may take; the browser pages by size too. */
export const HISTORY_PAGE_BYTES = 4_000_000;

/** The most answer columns an application file keeps. */
export const MAX_ANSWER_COLUMNS = 100;

/** The longest answer kept, as a long text question allows. */
export const MAX_ANSWER_CHARACTERS = 20_000;

/** The most rows of one state one read gives. */
export const HISTORY_ROWS_PAGE = 200;

export const historyKinds = ['applications', 'payments'] as const;
export type HistoryKind = (typeof historyKinds)[number];

export const historyKindLabels: Readonly<Record<HistoryKind, string>> = {
  applications: 'Applications and decisions',
  payments: 'Payments made',
};

/** What an application's outcome column may say, once each value is matched. */
export const historyOutcomes = [
  'accepted',
  'declined',
  'waitlisted',
  'withdrawn',
  'undecided',
] as const;
export type HistoryOutcome = (typeof historyOutcomes)[number];

export const historyOutcomeLabels: Readonly<Record<HistoryOutcome, string>> = {
  accepted: 'Awarded',
  declined: 'Declined',
  waitlisted: 'Waiting list',
  withdrawn: 'Withdrawn',
  undecided: 'No decision',
};

/** A column heading as the file writes it. */
export const headingSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[^\n\r\t]+$/);

const optionalHeading = headingSchema.nullable();

export const applicationColumnsSchema = z.strictObject({
  /** The earlier system's id for the application: its external reference. */
  reference: headingSchema,
  /** The round, by its title in the programme; without it every row is in `roundId`. */
  round: optionalHeading,
  /** A Fairfold id or an identifier such as GB-CHC-1234567. */
  organisation: optionalHeading,
  /** The organisation's name, matched exactly when no identifier matches. */
  organisationName: optionalHeading,
  /** The contact's email address; without it the organisation's first contact is taken. */
  contactEmail: optionalHeading,
  submittedOn: headingSchema,
  outcome: optionalHeading,
  awarded: optionalHeading,
  decidedOn: optionalHeading,
  /** Kept as the answers of a read-only legacy form, one long text question each. */
  answers: z.array(headingSchema).max(MAX_ANSWER_COLUMNS),
});

export const paymentColumnsSchema = z.strictObject({
  /** The earlier system's id for the payment. */
  reference: headingSchema,
  /** The application's reference in the earlier system. */
  application: headingSchema,
  paidOn: headingSchema,
  amount: headingSchema,
  /** A three-letter code; without it the application's currency. */
  currency: optionalHeading,
});

const common = {
  dates: z.enum(dateOrders),
};

export const historyMappingSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('applications'),
    columns: applicationColumnsSchema,
    /** The round every row is in, when the file has no round column. */
    roundId: idSchema.nullable(),
    /** Each value the outcome column holds, matched to an outcome. */
    outcomes: z
      .array(z.strictObject({ value: z.string().max(200), outcome: z.enum(historyOutcomes) }))
      .max(500),
    ...common,
  }),
  z.strictObject({ kind: z.literal('payments'), columns: paymentColumnsSchema, ...common }),
]);

export type HistoryMapping = z.infer<typeof historyMappingSchema>;
export type ApplicationMapping = Extract<HistoryMapping, { kind: 'applications' }>;
export type PaymentMapping = Extract<HistoryMapping, { kind: 'payments' }>;

/** The field a problem is about. */
export const historyFields = [
  'reference',
  'round',
  'organisation',
  'contactEmail',
  'submittedOn',
  'outcome',
  'awarded',
  'decidedOn',
  'answers',
  'application',
  'paidOn',
  'amount',
  'currency',
] as const;
export type HistoryField = (typeof historyFields)[number];

export const historyProblemCodes = [
  'missing',
  'invalid',
  'repeated',
  'taken',
  'differs',
  'unknown',
  'ambiguous',
  'no_stage',
  'no_contact',
  'unmatched_value',
  'already_applied',
  'too_long',
  'erased',
] as const;
export type HistoryProblemCode = (typeof historyProblemCodes)[number];

export const historyProblemSchema = z.object({
  field: z.enum(historyFields),
  code: z.enum(historyProblemCodes),
});
export type HistoryProblem = z.infer<typeof historyProblemSchema>;

export const historyFieldLabels: Readonly<Record<HistoryField, string>> = {
  reference: 'Reference',
  round: 'Round',
  organisation: 'Organisation',
  contactEmail: 'Contact email',
  submittedOn: 'Date submitted',
  outcome: 'Outcome',
  awarded: 'Amount awarded',
  decidedOn: 'Date decided',
  answers: 'Answers',
  application: 'Application reference',
  paidOn: 'Date paid',
  amount: 'Amount paid',
  currency: 'Currency',
};

/** What a later file may say differently about something loaded before. */
const applicationDifference: Partial<Record<HistoryField, string>> = {
  submittedOn: 'date submitted',
  outcome: 'outcome',
  awarded: 'amount awarded',
  decidedOn: 'date decided',
};
const paymentDifference: Partial<Record<HistoryField, string>> = {
  application: 'application',
  paidOn: 'date paid',
  amount: 'amount',
  currency: 'currency',
};

/** One problem in words, for the person fixing the file. */
export function historyProblemText({ field, code }: HistoryProblem): string {
  const label = historyFieldLabels[field];
  switch (code) {
    case 'missing':
      return `${label} is empty.`;
    case 'invalid':
      return field === 'reference' || field === 'application'
        ? `${label} must start with a letter or number and use only letters, numbers and . _ : / -.`
        : field.endsWith('On')
          ? `${label} is not a date we can read.`
          : `${label} is not an amount we can read.`;
    case 'repeated':
      return `${label} appears on another row of this file.`;
    case 'taken':
      return `${label} is already used by a record in Fairfold.`;
    case 'differs':
      return field in paymentDifference
        ? `This payment is already in Fairfold with a different ${paymentDifference[field] ?? 'value'}. Loaded payments never change.`
        : `This application is already in Fairfold with a different ${applicationDifference[field] ?? 'value'}. Change it there if the file is right.`;
    case 'unknown':
      return field === 'organisation'
        ? 'No organisation in the CRM has this identifier or name. Add it to the CRM first.'
        : field === 'contactEmail'
          ? 'No person in the CRM has this email address. Add them to the CRM first.'
          : field === 'application'
            ? 'No application has this reference. Load the applications first.'
            : `${label} does not match anything in Fairfold.`;
    case 'ambiguous':
      return 'More than one organisation in the CRM has this name. Use an identifier instead.';
    case 'no_stage':
      return 'The round has no stages to put the application in.';
    case 'no_contact':
      return 'The organisation has no contact in the CRM, and the row gives no email address.';
    case 'unmatched_value':
      return `${label} holds a value that is not matched to an outcome.`;
    case 'already_applied':
      return 'The applicant already has an application in this round.';
    case 'too_long':
      return `An answer is longer than ${formatNumber(MAX_ANSWER_CHARACTERS)} characters.`;
    case 'erased':
      return 'The applicant has been erased from the CRM.';
  }
}

const member = z.object({ membershipId: idSchema, name: z.string().nullable() });

export const historyCountsSchema = z.object({
  /** Rows the file has that have not been checked yet. */
  unchecked: z.int().min(0),
  ready: z.int().min(0),
  /** Of the rows that are ready, those that add a decision to an application already here. */
  decisions: z.int().min(0),
  problem: z.int().min(0),
  loaded: z.int().min(0),
  /** Rows loaded by an earlier import, which are left as they are. */
  known: z.int().min(0),
});

export const historyImportSchema = z.object({
  id: idSchema,
  title: z.string(),
  kind: z.enum(historyKinds),
  programme: z.object({ id: idSchema, title: z.string() }).nullable(),
  mapping: historyMappingSchema,
  rows: z.int().min(0),
  counts: historyCountsSchema,
  createdAt: z.iso.datetime(),
  createdBy: member,
  updatedAt: z.iso.datetime(),
});

export type HistoryImport = z.infer<typeof historyImportSchema>;

/**
 * The programmes and rounds a file of applications can be loaded into. The
 * history page reads them with its imports, so the member who loads history
 * needs no permission to manage programmes as well.
 */
export const historyProgrammeSchema = z.object({
  id: idSchema,
  title: z.string(),
  rounds: z.array(z.object({ id: idSchema, title: z.string() })),
});
export type HistoryProgramme = z.infer<typeof historyProgrammeSchema>;

/** The most history imports one list holds, newest first. */
export const MAX_LISTED_HISTORY_IMPORTS = 500;

export const historyImportsSchema = z.object({
  imports: z.array(historyImportSchema),
  programmes: z.array(historyProgrammeSchema),
  /** True when there are more imports than the list holds, so the page can say so. */
  truncated: z.boolean().optional(),
});
export type HistoryImports = z.infer<typeof historyImportsSchema>;

const rowCount = z.int().min(1).max(10_000_000);

export const historyImportInputSchema = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\n\r\t]*$/),
  programmeId: idSchema.nullable(),
  mapping: historyMappingSchema,
  /** How many rows the file has, not counting its heading row. */
  rowCount,
});

export type HistoryImportInput = z.infer<typeof historyImportInputSchema>;

export const historyMappingInputSchema = z.strictObject({
  mapping: historyMappingSchema,
  rowCount,
});

/** The most columns a page sends: every column the mapping can name. */
const MAX_PAGE_COLUMNS = MAX_ANSWER_COLUMNS + 10;

/** The highest row of a spreadsheet a history row may say it is on. */
export const MAX_HISTORY_LINE = 2_000_000_000;

/** One row of the file: its number (the heading row is row 0) and its cells, in `headings` order. */
export const historyRowInputSchema = z.strictObject({
  row: z.int().min(1).max(10_000_000),
  /**
   * The row the spreadsheet shows it on: the headings are row 1 and blank
   * rows are counted, so it is `row + 1` or more. Kept only to show a person
   * where to look; `row` is still what a row is known by. Optional, because a
   * browser on an earlier release sends none.
   */
  line: z.int().min(2).max(MAX_HISTORY_LINE).optional(),
  cells: z.array(z.string().max(MAX_ANSWER_CHARACTERS + 1)).max(MAX_PAGE_COLUMNS),
});

export const historyPageSchema = z.strictObject({
  /** The headings of the columns the mapping names, as the file writes them. */
  headings: z.array(headingSchema).min(1).max(MAX_PAGE_COLUMNS),
  rows: z.array(historyRowInputSchema).min(1).max(HISTORY_PAGE),
});

export type HistoryPage = z.infer<typeof historyPageSchema>;

/** A row with its cells by heading, as the server reads it. */
export interface HistoryRowInput {
  readonly row: number;
  /** The row the spreadsheet shows it on, where the browser said. */
  readonly line: number | null;
  readonly cells: Readonly<Record<string, string>>;
}

/**
 * The page's rows with their cells by heading; a heading given twice keeps
 * its first column. A cell loses any NUL character, which a file saved as
 * UTF-16 is full of and no record can hold.
 */
export function rowsOfPage(page: HistoryPage): HistoryRowInput[] {
  return page.rows.map(({ row, line, cells }) => {
    const byHeading: Record<string, string> = {};
    page.headings.forEach((heading, index) => {
      if (Object.hasOwn(byHeading, heading)) return;
      byHeading[heading] = (cells[index] ?? '').replaceAll('\u0000', '');
    });
    return { row, line: line ?? null, cells: byHeading };
  });
}

export const historyRowStates = ['ready', 'problem', 'loaded', 'known'] as const;
export type HistoryRowState = (typeof historyRowStates)[number];

export const historyRowSchema = z.object({
  row: z.int(),
  /**
   * The row the spreadsheet shows it on (the headings are row 1, blank rows
   * counted), or null for a row kept before this was: show `row + 1` then.
   */
  line: z.int().nullable(),
  reference: z.string().nullable(),
  state: z.enum(historyRowStates),
  problems: z.array(historyProblemSchema),
  /**
   * The application the row became or was paid against, once loaded, or the
   * one already here that it names.
   */
  application: z.object({ id: idSchema, name: z.string() }).nullable(),
});

export type HistoryRow = z.infer<typeof historyRowSchema>;

export const historyPageResultSchema = z.object({
  import: historyImportSchema,
  /** The rows of this page, as they now stand. */
  rows: z.array(historyRowSchema),
});

export type HistoryPageResult = z.infer<typeof historyPageResultSchema>;

export const historyRowsQuerySchema = z.strictObject({
  state: z.enum(historyRowStates).optional(),
  /** Rows after this row number, for the next page. */
  after: z.coerce.number().int().min(0).optional(),
});

export const historyRowsSchema = z.object({
  import: historyImportSchema,
  rows: z.array(historyRowSchema),
  /** The row number to read on from, or null on the last page. */
  next: z.int().nullable(),
});

export type HistoryRows = z.infer<typeof historyRowsSchema>;

/** A historic payment, as the grant page lists it. */
export const historyPaymentSchema = z.object({
  id: idSchema,
  reference: z.string(),
  paidOn: z.iso.date(),
  amountMinor: z.int(),
  currency: z.string(),
});

export const historyPaymentsSchema = z.object({ payments: z.array(historyPaymentSchema) });
export type HistoryPayments = z.infer<typeof historyPaymentsSchema>;

export const historyMessages = {
  mappingKind: 'The mapping is for a different kind of file. Start a new import for this file.',
  programmeNeeded: 'Choose the programme the applications were made to.',
  programmeNotForPayments: 'A payments file is not loaded into a programme.',
  roundNeeded: 'Choose a round, or the column that names each row’s round.',
  roundElsewhere: 'Choose a round in this import’s programme.',
} as const;

const manage = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.history.load',
  scope: 'tenant',
} as const;

const importParams = z.strictObject({ importId: idSchema });

export const listHistoryImports = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/history-imports',
  summary:
    'List the imports of grants history, with how far each has got, and the programmes and rounds a file can go into',
  responses: { 200: historyImportsSchema },
});

export const startHistoryImport = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/history-imports',
  summary: "Start an import of grants history from another system's file, with its mapping",
  body: historyImportInputSchema,
  responses: { 201: historyImportSchema },
});

export const getHistoryImport = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/history-imports/:importId',
  summary: 'Read an import of grants history',
  params: importParams,
  responses: { 200: historyImportSchema },
});

export const setHistoryMapping = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/history-imports/:importId/mapping',
  summary: "Change an import's mapping, for a file to be checked again",
  params: importParams,
  body: historyMappingInputSchema,
  responses: { 200: historyImportSchema },
});

export const checkHistoryRows = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/history-imports/:importId/check',
  summary: 'Check a page of rows and keep each problem, loading nothing',
  params: importParams,
  body: historyPageSchema,
  responses: { 200: historyPageResultSchema },
});

export const loadHistoryRows = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/history-imports/:importId/load',
  summary: 'Load a page of rows; a row with a problem or already loaded is left as it is',
  params: importParams,
  body: historyPageSchema,
  responses: { 200: historyPageResultSchema },
});

export const listHistoryRows = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/history-imports/:importId/rows',
  summary: "Read a page of an import's rows, by state",
  params: importParams,
  query: historyRowsQuerySchema,
  responses: { 200: historyRowsSchema },
});

export const listHistoryPayments = defineRoute({
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
  method: 'GET',
  path: '/console/submissions/:submissionId/history-payments',
  summary: 'List the payments another system made against an application',
  params: z.strictObject({ submissionId: idSchema }),
  responses: { 200: historyPaymentsSchema },
});

export const historyRoutes = {
  listHistoryImports,
  startHistoryImport,
  getHistoryImport,
  setHistoryMapping,
  checkHistoryRows,
  loadHistoryRows,
  listHistoryRows,
  listHistoryPayments,
} as const;
