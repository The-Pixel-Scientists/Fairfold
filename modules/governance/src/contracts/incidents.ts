// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Incidents (#394, ADR 0069): what happened, how serious it was, what was
// done, what was learned and who outside was told. Read and kept under
// permissions of their own. Safeguarding concerns and anything else that has
// to be kept to named people stay out: ADR 0037's restricted records are
// where those go.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { governanceMessages, says } from './messages.ts';
import { registerSettingsSchema } from './registers.ts';
import {
  dateSchema,
  line,
  namedSchema,
  optionalLine,
  pagedFields,
  pageSchema,
  paragraphs,
  timestampSchema,
} from './schemas.ts';

export const INCIDENT_PAGE_SIZE = 50;
export const INCIDENT_MONTHS = 12;
/** From this level of four an incident counts as serious. */
export const SERIOUS_FROM = 3;

export const incidentNeeds = {
  no_owner: 'Nobody is dealing with it',
  serious: 'Serious and still open',
  no_lessons: 'Closed with nothing learned recorded',
} as const;
export type IncidentNeed = keyof typeof incidentNeeds;
const needs = Object.keys(incidentNeeds) as [IncidentNeed, ...IncidentNeed[]];

const severitySchema = z.int().min(1).max(4);

export const incidentInputSchema = z
  .strictObject({
    title: line(200, governanceMessages.incidentTitle),
    kind: line(100, governanceMessages.incidentKind),
    severity: severitySchema,
    happenedOn: dateSchema,
    reportedOn: dateSchema,
    description: paragraphs(10_000),
    done: paragraphs(10_000),
    lessons: paragraphs(10_000),
    ownerId: idSchema.nullable(),
    riskId: idSchema.nullable(),
  })
  .refine(({ happenedOn, reportedOn }) => reportedOn >= happenedOn, {
    ...says(governanceMessages.reportedOn),
    path: ['reportedOn'],
  });
export type IncidentInput = z.infer<typeof incidentInputSchema>;

export const incidentNoticeInputSchema = z.strictObject({
  told: line(200, governanceMessages.told),
  toldOn: dateSchema,
  reference: optionalLine(100),
});
export type IncidentNoticeInput = z.infer<typeof incidentNoticeInputSchema>;

export const incidentQuerySchema = z.strictObject({
  search: z.string().trim().max(100, says(governanceMessages.searchTooLong)).optional(),
  state: z.enum(['open', 'closed']).optional(),
  kind: z.string().max(100).optional(),
  severity: z.enum(['1', '2', '3', '4']).optional(),
  need: z.enum(needs).optional(),
  page: pageSchema,
});
export type IncidentQuery = z.infer<typeof incidentQuerySchema>;

export const incidentRowSchema = z.object({
  id: idSchema,
  title: z.string(),
  kind: z.string(),
  severity: severitySchema,
  happenedOn: dateSchema,
  reportedOn: dateSchema,
  owner: namedSchema.nullable(),
  /** How many outside bodies were told. */
  told: z.int().min(0),
  openTasks: z.int().min(0),
  closedOn: dateSchema.nullable(),
});
export type IncidentRow = z.infer<typeof incidentRowSchema>;

export const incidentListSchema = z.object({
  today: dateSchema,
  settings: registerSettingsSchema,
  incidents: z.array(incidentRowSchema),
  ...pagedFields,
  figures: z.object({
    open: z.int(),
    closed: z.int(),
    serious: z.int(),
    noOwner: z.int(),
    noLessons: z.int(),
    /** Happened in the last twelve months, and in the twelve before. */
    year: z.int(),
    yearBefore: z.int(),
    /** Days from report to close, on average, for those closed in the last twelve months. */
    daysToClose: z.int().nullable(),
  }),
  /** How many happened in each month, oldest first. */
  months: z.array(z.object({ month: z.string(), count: z.int(), serious: z.int() })),
  /** How many of each kind happened in the last twelve months, most first. */
  kinds: z.array(z.object({ kind: z.string(), count: z.int() })),
  /** Every kind in use, for the filter. */
  allKinds: z.array(z.string()),
});
export type IncidentList = z.infer<typeof incidentListSchema>;

export const incidentSchema = incidentRowSchema.extend({
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  settings: registerSettingsSchema,
  today: dateSchema,
  description: z.string(),
  done: z.string(),
  lessons: z.string(),
  risk: namedSchema.nullable(),
  notices: z.array(
    z.object({ id: idSchema, told: z.string(), toldOn: dateSchema, reference: z.string() }),
  ),
});
export type Incident = z.infer<typeof incidentSchema>;
