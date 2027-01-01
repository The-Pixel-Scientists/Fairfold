// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Progress reports an award owes (v0.3.0), and the overdue ladder staff
// chase them by.
//
// - Staff who record decisions schedule a report, with a title and a due
//   date, on an application with an accepted decision, and remove one that
//   has not been sent. Each records `grants.application.progress_report_*`
//   with the report id only.
// - A report asks the form its round set when it was scheduled (migration
//   0231), or, where the round set none, one box for its text. The grantee
//   writes it on a page of its own once it opens, the round's due-soon days
//   before its due date; what they write is saved as a draft as they go, and
//   sent when every required question is answered. Sending leaves a message
//   on the application's thread (ADR 0030) saying so. A report that was sent
//   back can be changed and sent again. Reports sent before 0231 were their
//   message's text, which staff still read from the thread.
// - Staff who manage a round set its report form; a report already owed
//   keeps the form it was scheduled with.
// - A condition of the award may wait for a report (award/routes.ts):
//   accepting the report meets it, so the payment it holds can go.
// - Staff accept a sent report, or send it back with a reason, which goes to
//   the applicant as a funder message and so by email (ADR 0033).
// - Staff who view applications chase a report not yet sent, or sent back,
//   with a reminder: a funder message, and so an email, saying when it was
//   due. The report counts its reminders and keeps when the last went.
// - How late a report is puts it on a step of the ladder, counted from its
//   due date when it is read: upcoming, due soon (within 14 days), overdue
//   (1 to 27 days late) and escalate (28 days late or more). A sent report
//   waits for review; an accepted one is off the ladder.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute, projectedAnswersSchemas } from '@pixel-scientists/domain/api';
import { enteredDay } from '@pixel-scientists/domain/platform';
import {
  answersSchema,
  formDefinitionSchema,
  questionsOf,
  sectionIdSchema,
  type FormDefinition,
} from '@pixel-scientists/domain/forms';
import { z } from 'zod';

import { formDefinitionInputSchema } from '../forms/inputs.ts';
import { reportMessages, says } from './messages.ts';
import type { ReportMessageKey } from './messages.ts';

/** The most reports one award owes. */
export const MAX_REPORTS = 40;

/**
 * Days before its due date that a report is due soon, and days late that it
 * is escalated, unless its round sets its own (migration 0133).
 */
export const DUE_SOON_DAYS = 14;
export const ESCALATE_AFTER_DAYS = 28;

/** A round's ladder: when its reports are due soon and when a late one is escalated, in days. */
export type LadderDays = { dueSoonDays: number; escalateAfterDays: number };

export const defaultLadderDays: LadderDays = {
  dueSoonDays: DUE_SOON_DAYS,
  escalateAfterDays: ESCALATE_AFTER_DAYS,
};

/** A report's state, with the words the console and portal show. */
export const reportStates = {
  due: 'Not sent',
  submitted: 'Sent',
  returned: 'Sent back',
  accepted: 'Accepted',
} as const;

export type ReportState = keyof typeof reportStates;

export const reportStateSchema = z.enum(
  Object.keys(reportStates) as [ReportState, ...ReportState[]],
);

/** The overdue ladder's steps, in the order staff work through them, with their words. */
export const ladderSteps = {
  escalate: 'Escalate',
  overdue: 'Overdue',
  due_soon: 'Due soon',
  to_review: 'To review',
  upcoming: 'Upcoming',
  accepted: 'Accepted',
} as const;

export type LadderStep = keyof typeof ladderSteps;

export const ladderStepSchema = z.enum(Object.keys(ladderSteps) as [LadderStep, ...LadderStep[]]);

/**
 * The step a report is on, from its state, how many days late it is
 * (negative while it is not yet due) and its round's ladder.
 */
export function ladderStep(
  state: ReportState,
  daysLate: number,
  days: LadderDays = defaultLadderDays,
): LadderStep {
  if (state === 'accepted') return 'accepted';
  if (state === 'submitted') return 'to_review';
  if (daysLate >= days.escalateAfterDays) return 'escalate';
  if (daysLate >= 1) return 'overdue';
  if (daysLate >= -days.dueSoonDays) return 'due_soon';
  return 'upcoming';
}

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** Writing of up to `max` characters, line breaks allowed, trimmed, free of hidden characters. */
const writing = (max: number, empty: ReportMessageKey, tooLong: ReportMessageKey) =>
  z
    .string()
    .trim()
    .refine((value) => value !== '', { ...says(reportMessages[empty]), abort: true })
    .refine((value) => value.length <= max, { ...says(reportMessages[tooLong]), abort: true })
    .refine((value) => !HIDDEN_IN_TEXT.test(value), says(reportMessages.hiddenCharacters));

/** The first and last day a report covers, which the figures given in it are for. */
export const reportPeriodSchema = z.strictObject({ from: enteredDay(), to: enteredDay() });

export type ReportPeriod = z.infer<typeof reportPeriodSchema>;

/** A period as it is read back. One stored before days were held to a range is still read. */
const storedPeriodSchema = z.strictObject({ from: z.iso.date(), to: z.iso.date() });

export const reportInputSchema = z.strictObject({
  title: z
    .string()
    .trim()
    .refine((value) => value !== '', { ...says(reportMessages.title), abort: true })
    .refine((value) => value.length <= 120, { ...says(reportMessages.titleTooLong), abort: true })
    .refine((value) => !HIDDEN.test(value), says(reportMessages.hiddenCharacters)),
  dueOn: enteredDay(reportMessages.dueOn),
  /** The period it covers. Without one, a report that asks for figures covers the time since the one before it. */
  covers: reportPeriodSchema
    .refine(({ from, to }) => from <= to, { ...says(reportMessages.coversOrder), path: ['to'] })
    .nullable()
    .default(null),
});

export type ReportInput = z.input<typeof reportInputSchema>;

/**
 * The form a report asks when its round sets none: one box for its text. A
 * funder replaces it with its own in the round's report form.
 */
export const defaultReportForm: FormDefinition = formDefinitionSchema.parse({
  sections: [
    {
      id: 's_report',
      title: 'Your progress report',
      fields: [
        {
          id: 'f_report',
          type: 'long_text',
          label: 'How is the work going?',
          hint: 'Tell us what you have done since your last report, what has changed, and anything that has not gone to plan.',
          required: true,
          maxCharacters: 5000,
        },
      ],
    },
  ],
});

/**
 * A report form as stored (a round's or a report's), read through the form
 * engine's schema so its defaults are filled in; none stays none. A stored
 * form the engine cannot read is a fault, never a form.
 */
export function storedReportForm(stored: unknown): FormDefinition | null {
  if (stored === null || stored === undefined) return null;
  const parsed = formDefinitionSchema.safeParse(stored);
  if (!parsed.success) throw new Error('A stored report form cannot be read.');
  return parsed.data;
}

/**
 * A report form without what only an application form does: a progress
 * report stops no one, and has no blind reviewers to hide an answer from.
 * A form copied from an application form loses both when saved.
 */
export function asReportForm<T extends FormDefinition | z.input<typeof formDefinitionInputSchema>>(
  definition: T,
): T {
  return {
    ...definition,
    sections: definition.sections.map((section) => ({
      ...section,
      fields: section.fields.map((field) => {
        if (!('eligibility' in field) && !('identity' in field)) return field;
        const kept = Object.fromEntries(
          Object.entries(field).filter(([key]) => key !== 'eligibility'),
        );
        return 'identity' in kept ? { ...kept, identity: false } : kept;
      }),
    })),
  };
}

/** A round's report form, or none for the default. It asks no file question. */
export const reportFormInputSchema = z.strictObject({
  definition: formDefinitionInputSchema
    .refine(
      (definition) => questionsOf(definition).every((field) => field.type !== 'file'),
      says(reportMessages.noFiles),
    )
    .nullable(),
});

export type ReportFormInput = z.input<typeof reportFormInputSchema>;

/** A round's report form as staff see it: its own, or none, and the default it falls back to. */
export const reportFormSchema = z.object({
  definition: formDefinitionSchema.nullable(),
  defaultDefinition: formDefinitionSchema,
  /** When the round last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type ReportForm = z.infer<typeof reportFormSchema>;

/** What the grantee has written so far. Saving checks it as a draft; sending checks it in full. */
export const reportAnswersSchema = z.strictObject({ answers: answersSchema });

export type ReportAnswers = z.input<typeof reportAnswersSchema>;

/** When a draft was saved. */
export const reportDraftSavedSchema = z.object({
  savedAt: z.iso.datetime(),
  /** The same moment, which the next save is checked against (ADR 0089). Absent from an older server. */
  updatedAt: z.iso.datetime().optional(),
});

export type ReportDraftSaved = z.infer<typeof reportDraftSavedSchema>;

/** The most sections one report sent back can carry a note on. */
export const MAX_SECTION_NOTES = 50;

/**
 * Why a report goes back, which the applicant reads as a message from the
 * funder, with a note on what to change in any section of its form.
 */
export const reportReturnSchema = z.strictObject({
  reason: writing(1500, 'reason', 'reasonTooLong'),
  sections: z
    .array(
      z.strictObject({
        sectionId: sectionIdSchema,
        note: writing(1000, 'sectionNote', 'sectionNoteTooLong'),
      }),
    )
    .max(MAX_SECTION_NOTES)
    .refine(
      (notes) => new Set(notes.map((note) => note.sectionId)).size === notes.length,
      says(reportMessages.sectionTwice),
    )
    .default([]),
});

export type ReportReturn = z.input<typeof reportReturnSchema>;

/** A note on one section of a report sent back, with the section's title. */
export const returnNoteSchema = z.object({
  sectionId: sectionIdSchema,
  section: z.string(),
  note: z.string(),
});

export type ReturnNote = z.infer<typeof returnNoteSchema>;

/** The notes as a report keeps them (migration 0307), by section id alone. */
export const storedReturnNotesSchema = z.array(
  z.object({ sectionId: sectionIdSchema, note: z.string() }),
);

/** A report as the applicant sees it. */
export const applicantReportSchema = z.object({
  id: idSchema,
  title: z.string(),
  dueOn: z.iso.date(),
  state: reportStateSchema,
  step: ladderStepSchema,
  submittedAt: z.iso.datetime().nullable(),
  /** The period it covers, where staff set one or its form asks for figures; null for neither. */
  covers: storedPeriodSchema.nullable(),
  /** The day it opens for writing: its round's due-soon days before it is due. */
  opensOn: z.iso.date(),
  /** Whether the grantee can write and send it now: open and not sent, or sent back. */
  writable: z.boolean(),
  /** What to change in each section, from the last time it was sent back (migration 0307). */
  returnNotes: z.array(returnNoteSchema),
});

export type ApplicantReport = z.infer<typeof applicantReportSchema>;

/** One report on its own page: the form it asks and what the grantee has written so far. */
export const applicantReportDetailSchema = applicantReportSchema.extend({
  definition: formDefinitionSchema,
  answers: projectedAnswersSchemas.applicant,
  savedAt: z.iso.datetime().nullable(),
  /** When its answers were last saved, or when it was asked for (ADR 0089). Absent from an older server. */
  updatedAt: z.iso.datetime().optional(),
});

export type ApplicantReportDetail = z.infer<typeof applicantReportDetailSchema>;

/** A report as staff see it on an application: with the text last sent, when there is one. */
export const reportSchema = applicantReportSchema.extend({
  daysLate: z.int(),
  reminders: z.int(),
  remindedAt: z.iso.datetime().nullable(),
  /** The text of a report sent before report forms (migration 0231), from its message. */
  body: z.string().nullable(),
  /** The form it asks, once sent; none for a report sent as text. */
  definition: formDefinitionSchema.nullable(),
  /** What was sent, as staff may see it; empty until it is sent. */
  answers: projectedAnswersSchemas.staff,
  reviewedAt: z.iso.datetime().nullable(),
  /** When its due date last moved, or when it was asked for (ADR 0089). Absent from an older server. */
  updatedAt: z.iso.datetime().optional(),
});

export type Report = z.infer<typeof reportSchema>;

export const reportListSchema = z.object({
  /** Whether an award is recorded: until one is, a report cannot be added. */
  awarded: z.boolean(),
  reports: z.array(reportSchema),
});

export type ReportList = z.infer<typeof reportListSchema>;

export const applicantReportListSchema = z.object({ reports: z.array(applicantReportSchema) });

export type ApplicantReportList = z.infer<typeof applicantReportListSchema>;

/** Only reports on these steps; every step but accepted when left out. */
export const ladderQuerySchema = z.strictObject({ step: ladderStepSchema.optional() });

export type LadderQuery = z.infer<typeof ladderQuerySchema>;

/** One report on the ladder, with the application and organisation it is for. */
export const ladderEntrySchema = z.object({
  id: idSchema,
  submissionId: idSchema,
  organisation: z.object({ id: idSchema, name: z.string() }),
  title: z.string(),
  dueOn: z.iso.date(),
  state: reportStateSchema,
  step: ladderStepSchema,
  daysLate: z.int(),
  reminders: z.int(),
  remindedAt: z.iso.datetime().nullable(),
});

export type LadderEntry = z.infer<typeof ladderEntrySchema>;

/** Every report not yet accepted, the latest first, with a count for each step. */
export const ladderSchema = z.object({
  reports: z.array(ladderEntrySchema),
  counts: z.record(ladderStepSchema, z.int()),
});

export type Ladder = z.infer<typeof ladderSchema>;

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

const change = { ...read, permission: 'grants.decisions.record' } as const;

const mine = {
  audience: 'portal',
  module: 'grants',
  permission: 'grants.applications.apply',
  scope: 'own_application',
} as const;

const manage = { ...read, permission: 'grants.programmes.manage' } as const;

const submission = z.strictObject({ submissionId: idSchema });
const round = z.strictObject({ roundId: idSchema });
const submissionReport = z.strictObject({ submissionId: idSchema, reportId: idSchema });
const application = z.strictObject({ applicationId: idSchema });
const applicationReport = z.strictObject({ applicationId: idSchema, reportId: idSchema });

export const listReports = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/progress-reports',
  summary: "Read the progress reports a submission's award owes, recording the read of their text",
  params: submission,
  responses: { 200: reportListSchema },
});

export const scheduleReport = defineRoute({
  ...change,
  method: 'POST',
  idempotent: true,
  path: '/console/submissions/:submissionId/progress-reports',
  summary: 'Schedule a progress report an award owes, with its due date',
  params: submission,
  body: reportInputSchema,
  responses: { 201: reportSchema },
});

export const removeReport = defineRoute({
  ...change,
  method: 'DELETE',
  path: '/console/submissions/:submissionId/progress-reports/:reportId',
  summary: 'Remove a progress report that has not been sent',
  params: submissionReport,
  responses: { 204: null },
});

export const acceptReport = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/progress-reports/:reportId/acceptance',
  summary: 'Accept a progress report the applicant sent',
  params: submissionReport,
  responses: { 200: reportSchema },
});

export const returnReport = defineRoute({
  ...change,
  method: 'POST',
  idempotent: true,
  path: '/console/submissions/:submissionId/progress-reports/:reportId/return',
  summary: 'Send a progress report back to the applicant, with the reason as a message',
  params: submissionReport,
  body: reportReturnSchema,
  responses: { 200: reportSchema },
});

export const remindReport = defineRoute({
  ...read,
  permission: 'grants.applications.message',
  method: 'POST',
  idempotent: true,
  path: '/console/submissions/:submissionId/progress-reports/:reportId/reminder',
  summary: 'Remind the applicant of a progress report not yet sent, as a message',
  params: submissionReport,
  responses: { 200: reportSchema },
});

export const getLadder = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/progress-reports',
  outside: { carries: 'personal', tool: 'list_progress_reports' },
  summary: 'Read every progress report not yet accepted, by step of the overdue ladder',
  query: ladderQuerySchema,
  responses: { 200: ladderSchema },
});

export const listApplicantReports = defineRoute({
  ...mine,
  method: 'GET',
  path: '/portal/applications/:applicationId/progress-reports',
  summary: "Read the progress reports one of the caller's grants owes",
  params: application,
  responses: { 200: applicantReportListSchema },
});

export const getApplicantReport = defineRoute({
  ...mine,
  method: 'GET',
  path: '/portal/applications/:applicationId/progress-reports/:reportId',
  summary: "Read one of the caller's progress reports, with its form and what they have written",
  params: applicationReport,
  responses: { 200: applicantReportDetailSchema },
});

export const saveReportDraft = defineRoute({
  ...mine,
  method: 'PUT',
  path: '/portal/applications/:applicationId/progress-reports/:reportId/draft',
  refusesStale: true,
  summary: 'Save what the caller has written of an open progress report, to finish later',
  params: applicationReport,
  body: reportAnswersSchema,
  responses: { 200: reportDraftSavedSchema },
});

export const submitReport = defineRoute({
  ...mine,
  method: 'POST',
  idempotent: true,
  path: '/portal/applications/:applicationId/progress-reports/:reportId/submission',
  summary: 'Send the funder a progress report, leaving a message on the application to say so',
  params: applicationReport,
  body: reportAnswersSchema,
  responses: { 200: applicantReportSchema },
});

export const getReportForm = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/rounds/:roundId/report-form',
  summary: "Read the form a round's progress reports ask",
  params: round,
  responses: { 200: reportFormSchema },
});

export const saveReportForm = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/rounds/:roundId/report-form',
  summary: "Set the form a round's progress reports ask, or go back to the default",
  params: round,
  body: reportFormInputSchema,
  responses: { 200: reportFormSchema },
});

export const reportRoutes = {
  listReports,
  scheduleReport,
  removeReport,
  acceptReport,
  returnReport,
  remindReport,
  getLadder,
  listApplicantReports,
  getApplicantReport,
  saveReportDraft,
  submitReport,
  getReportForm,
  saveReportForm,
} as const;
