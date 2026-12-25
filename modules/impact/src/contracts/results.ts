// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Results: the figure reported for an indicator over a period, for one
// programme or for the funder as a whole, with a note and evidence. A result
// is a total about the work, never a record about one person: it names no
// party. Its note and captions must not name a person either, as the
// console says beside each box, so they are classified as internal
// (packages/db/classification): impact has no path from a row to a
// person, so it could not answer a subject access request for one.
//
// Evidence is `app.file` ids with a caption (ADR 0030); files are uploaded
// through the platform's file routes first. A figure taken from a grantee's
// report names the application whose grant it was reported for, and has the
// source `monitoring_report`; one the funder measured itself names none and
// is `manual`. The application is grants' record: impact holds its id alone
// and the server checks it through grants (ADR 0016). It may name the
// progress report the figure was in as well (#397). A figure from one of the
// charity's own projects names the project the same way, is checked through
// Activities, and has the source `project` (ADR 0074). A figure worked out
// from the answers to one of the organisation's own forms names the form and
// has the source `form`; it is recorded through form-figures.ts, which adds
// the answers up, never typed in. One counted from the
// cases in a service of Case Management names the service and has the source
// `casework`; it is recorded through casework-figures.ts (ADR 0092). Like its indicator, programme and period,
// what a result is from never changes.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { figureSchema } from './figures.ts';
import { impactMessages, says } from './messages.ts';
import {
  cursorSchema,
  itemIdSchema,
  line,
  paragraphs,
  periodInOrder,
  periodShape,
  timestampSchema,
  unique,
} from './schemas.ts';

export const resultSources = [
  'manual',
  'monitoring_report',
  'project',
  'form',
  'casework',
] as const;

export type ResultSource = (typeof resultSources)[number];

export const MAX_EVIDENCE = 20;

const evidenceSchema = z.strictObject({ fileId: idSchema, caption: z.string() });

/** What a result records, besides what it is for. */
const resultShape = {
  value: figureSchema,
  note: paragraphs(2000),
  evidence: z
    .array(evidenceSchema.extend({ caption: line(200, impactMessages.caption) }))
    .max(MAX_EVIDENCE)
    .refine(...unique((item: { fileId: string }) => item.fileId)),
};

export const resultInputSchema = z
  .strictObject({
    frameworkId: idSchema,
    indicatorId: itemIdSchema,
    programmeId: idSchema.nullable(),
    /** The application whose grant the figure was reported for; null for the funder's own measurement. */
    applicationId: idSchema.nullable().default(null),
    /** The progress report of that grant the figure was in, where there is one. */
    reportId: idSchema.nullable().default(null),
    /** The charity's own project the figure is from, which no programme pays for. */
    projectId: idSchema.nullable().default(null),
    ...periodShape,
    ...resultShape,
  })
  .refine(periodInOrder, { ...says(impactMessages.periodOrder), path: ['periodEnd'] })
  .refine((body) => body.projectId === null || body.applicationId === null, {
    ...says(impactMessages.oneSource),
    path: ['projectId'],
  })
  .refine((body) => body.projectId === null || body.programmeId === null, {
    ...says(impactMessages.projectProgramme),
    path: ['programmeId'],
  });

export type ResultInput = z.infer<typeof resultInputSchema>;

/** A correction: a result stays with its indicator, programme and period. */
export const resultUpdateSchema = z.strictObject(resultShape);

export type ResultUpdate = z.infer<typeof resultUpdateSchema>;

export const resultSchema = z.object({
  id: idSchema,
  frameworkId: idSchema,
  indicatorId: itemIdSchema,
  programmeId: idSchema.nullable(),
  applicationId: idSchema.nullable(),
  /** The progress report it came from, where it came from one. */
  reportId: idSchema.nullable(),
  projectId: idSchema.nullable(),
  /** The form whose answers it was worked out from. */
  formId: idSchema.nullable(),
  /** The casework service whose cases it counts. */
  caseServiceId: idSchema.nullable(),
  ...periodShape,
  value: z.number(),
  note: z.string(),
  evidence: z.array(evidenceSchema),
  source: z.enum(resultSources),
  recordedAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Result = z.infer<typeof resultSchema>;

/** A framework's results, latest period first, for one indicator, programme, application or project, or all. */
export const resultQuerySchema = z.strictObject({
  frameworkId: idSchema,
  indicatorId: itemIdSchema.optional(),
  programmeId: idSchema.optional(),
  applicationId: idSchema.optional(),
  projectId: idSchema.optional(),
  cursor: cursorSchema.optional(),
});

export type ResultQuery = z.infer<typeof resultQuerySchema>;

export const resultPageSchema = z.object({
  results: z.array(
    resultSchema.omit({ note: true, evidence: true }).extend({
      evidenceCount: z.int().min(0),
      /** What the progress report it came from is called; null for none. */
      report: z.string().nullable(),
      /** The title of the form it was worked out from; null for none. */
      form: z.string().nullable(),
      /** The name of the casework service it counts; null for none. */
      caseService: z.string().nullable(),
    }),
  ),
  nextCursor: cursorSchema.nullable(),
});

export type ResultPage = z.infer<typeof resultPageSchema>;

/** The most rows one results export holds; a member narrows a longer one by indicator or programme. */
export const MAX_RESULT_EXPORT_ROWS = 20000;

/** A framework's results to take out as CSV: all of them, or one indicator's or programme's. */
export const resultExportQuerySchema = resultQuerySchema.omit({
  applicationId: true,
  projectId: true,
  cursor: true,
});

export type ResultExportQuery = z.infer<typeof resultExportQuerySchema>;

export const resultExportSchema = z.object({
  filename: z.string(),
  /** The file itself, with the platform's CSV escaping. */
  csv: z.string(),
  /** How many results the file holds. */
  count: z.int().min(0),
  /** Whether more results matched than MAX_RESULT_EXPORT_ROWS: narrow the export. */
  truncated: z.boolean(),
});

export type ResultExport = z.infer<typeof resultExportSchema>;
