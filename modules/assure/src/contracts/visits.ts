// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Monitoring visits to an organisation, for a funded application or none.
// Attendees are `party.person` ids and evidence is `app.file` ids with a
// caption (ADR 0030); files are uploaded through the platform's file routes
// first. Findings are free text about the organisation and may name people,
// so they are personal.
//
// A visit may name the staff going on it, by membership, and use one of the
// tenant's checklists. Its answers stay with the version it was given (rule
// 7), and a file answer is an evidence file with the item's id. The Field App
// takes a planned visit out on a phone (ADR 0080).
//
// `assure.visits.manage` lists, records (`assure.visit.recorded`), reads
// (`assure.visit.viewed`) and changes (`assure.visit.updated`) visits.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes, fileViewSchema, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import { checklistSchema, visitAnswersInputSchema, visitAnswersSchema } from './checklists.ts';
import { assureMessages } from './messages.ts';
import {
  choice,
  cursorSchema,
  dateSchema,
  line,
  paragraphs,
  timestampSchema,
  unique,
} from './schemas.ts';

export const visitTypes = ['in_person', 'video_call', 'phone_call'] as const;

const followUpSchema = z.strictObject({
  action: z.string(),
  dueOn: dateSchema.nullable(),
  done: z.boolean(),
});

const evidenceSchema = z.strictObject({
  fileId: idSchema,
  caption: z.string(),
  /** The checklist item the file answers, or null. */
  itemId: idSchema.nullable(),
});

/** The most follow-up actions a visit holds, from the console and from phones together. */
export const MAX_FOLLOW_UPS = 200;
/** The most files a visit holds, and the most staff going on one. */
export const MAX_VISIT_FILES = 20;
export const MAX_VISIT_MEMBERS = 20;

/** What a visit records, besides whom it is for. */
const visitShape = {
  visitedOn: dateSchema,
  /** Booked but not yet made: the date is when it is planned for. */
  planned: z.boolean().default(false),
  type: choice(visitTypes, assureMessages.visitType),
  attendeePersonIds: z
    .array(idSchema)
    .max(50)
    .refine(...unique((id: string) => id)),
  findings: paragraphs(10_000),
  followUps: z
    .array(followUpSchema.extend({ action: line(300, assureMessages.followUp) }))
    .max(MAX_FOLLOW_UPS),
  evidence: z
    .array(
      evidenceSchema.extend({
        caption: line(200, assureMessages.caption),
        itemId: idSchema.nullable().default(null),
      }),
    )
    .max(MAX_VISIT_FILES)
    .refine(...unique((item: { fileId: string }) => item.fileId)),
  /** The staff going, by membership. Left out, the visit keeps those it has. */
  goingIds: z
    .array(idSchema)
    .max(MAX_VISIT_MEMBERS)
    .refine(...unique((id: string) => id))
    .optional(),
  /**
   * The checklist to fill in, or null for none. Left out, the visit keeps the
   * one it has. A visit keeps the version it was first given.
   */
  checklistId: idSchema.nullable().optional(),
  /** Answers by item id. Left out, the visit keeps those it has. */
  checklistAnswers: visitAnswersInputSchema.optional(),
};

export const visitInputSchema = z.strictObject({
  organisationId: idSchema,
  applicationId: idSchema.nullable(),
  ...visitShape,
});

export type VisitInput = z.infer<typeof visitInputSchema>;

/** A visit stays with its organisation and application. */
export const visitUpdateSchema = z.strictObject(visitShape);

export type VisitUpdate = z.infer<typeof visitUpdateSchema>;

const visitorSchema = z.strictObject({ membershipId: idSchema, name: z.string().nullable() });

export type Visitor = z.infer<typeof visitorSchema>;

export const visitSchema = z.strictObject({
  id: idSchema,
  organisationId: idSchema,
  /** The organisation's name as it reads now, so a list of visits says whom each was to. */
  organisationName: z.string(),
  applicationId: idSchema.nullable(),
  visitedOn: dateSchema,
  planned: z.boolean(),
  type: z.enum(visitTypes),
  attendeePersonIds: z.array(idSchema),
  /** The same people in the same order, each with their name as it reads now, or null once erased. */
  attendees: z.array(z.strictObject({ id: idSchema, name: z.string().nullable() })),
  findings: z.string(),
  followUps: z.array(followUpSchema),
  /** Each file with its name, or null where the file has been erased. */
  evidence: z.array(evidenceSchema.extend({ name: z.string().nullable() })),
  /** The staff going, each with a null name where their record holds none. */
  members: z.array(visitorSchema),
  /** The checklist as it was when the visit was given it, or null for none. */
  checklist: checklistSchema.nullable(),
  checklistAnswers: visitAnswersSchema,
  recordedAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Visit = z.infer<typeof visitSchema>;

/** Newest visit first, on or between the dates given, for a calendar. */
export const visitQuerySchema = z.strictObject({
  organisationId: idSchema.optional(),
  applicationId: idSchema.optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  cursor: cursorSchema.optional(),
});

export const visitPageSchema = z.strictObject({
  visits: z.array(
    visitSchema
      .pick({
        id: true,
        organisationId: true,
        organisationName: true,
        applicationId: true,
        visitedOn: true,
        planned: true,
        type: true,
      })
      .extend({ openFollowUps: z.int().min(0) }),
  ),
  nextCursor: cursorSchema.nullable(),
});

const manage = {
  audience: 'console',
  module: 'assure',
  scope: 'tenant',
  permission: 'assure.visits.manage',
} as const;

const visit = { params: z.strictObject({ visitId: idSchema }) } as const;

export const listVisits = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/visits',
  outside: { carries: 'personal', tool: 'list_visits' },
  summary: 'List monitoring visits, for an organisation or application, a page at a time',
  query: visitQuerySchema,
  responses: { 200: visitPageSchema },
});

/** Whom and what a visit may be given: staff who may record visits, and the checklists in use. */
export const visitChoicesSchema = z.strictObject({
  members: z.array(visitorSchema),
  checklists: z.array(checklistSchema),
});

export const getVisitChoices = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/visit-choices',
  summary: 'List the staff who may go on a visit and the checklists one may use',
  responses: { 200: visitChoicesSchema },
});

export const createVisit = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/visits',
  summary: 'Record a monitoring visit',
  body: visitInputSchema,
  responses: { 201: visitSchema },
});

export const getVisit = defineRoute({
  ...manage,
  ...visit,
  method: 'GET',
  path: '/console/visits/:visitId',
  summary: 'Read a monitoring visit with its findings, follow-ups and evidence',
  responses: { 200: visitSchema },
});

export const getVisitHistory = defineRoute({
  ...manage,
  ...visit,
  method: 'GET',
  path: '/console/visits/:visitId/history',
  summary: 'Read the changes to a monitoring visit, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const updateVisit = defineRoute({
  ...manage,
  ...visit,
  // An agent proposes a visit's date, kind and findings, for a person to decide on (ADR 0082).
  proposes: {
    carries: 'personal',
    tool: 'visit',
    title: 'Change a monitoring visit',
    change: visitUpdateSchema.pick({ visitedOn: true, type: true, findings: true }).partial(),
    fields: { visitedOn: 'Date of the visit', type: 'How it takes place', findings: 'Findings' },
  },
  method: 'PUT',
  refusesStale: true,
  path: '/console/visits/:visitId',
  summary: "Change a monitoring visit's record",
  body: visitUpdateSchema,
  responses: { 200: visitSchema },
});

export const uploadVisitFile = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/visit-files',
  summary: "Upload a file to add to a visit's evidence, scanned before it is stored",
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: fileViewSchema },
});

export const downloadVisitEvidence = defineRoute({
  ...manage,
  params: z.strictObject({ visitId: idSchema, fileId: idSchema }),
  method: 'GET',
  path: '/console/visits/:visitId/evidence/:fileId',
  summary: "Download one of a visit's evidence files, recording the read",
  responses: { 200: { raw: fileTypes } },
});

export const visitRoutes = {
  listVisits,
  getVisitChoices,
  createVisit,
  getVisit,
  getVisitHistory,
  updateVisit,
  uploadVisitFile,
  downloadVisitEvidence,
} as const;
