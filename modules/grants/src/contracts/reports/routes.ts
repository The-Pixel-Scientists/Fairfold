// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Progress reports an award owes (v0.3.0), and the overdue ladder staff
// chase them by.
//
// - Staff who record decisions schedule a report, with a title and a due
//   date, on an application with an accepted decision, and remove one that
//   has not been sent. Each records `grants.application.progress_report_*`
//   with the report id only.
// - The applicant sends a report from the portal as a message on the
//   application's thread (ADR 0030), so its text sits with their other
//   messages for subject access and erasure. A report that was sent back can
//   be sent again.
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
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { reportMessages, says } from './messages.ts';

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
const writing = (max: number, empty: 'body' | 'reason', tooLong: 'bodyTooLong' | 'reasonTooLong') =>
  z
    .string()
    .trim()
    .refine((value) => value !== '', { ...says(reportMessages[empty]), abort: true })
    .refine((value) => value.length <= max, { ...says(reportMessages[tooLong]), abort: true })
    .refine((value) => !HIDDEN_IN_TEXT.test(value), says(reportMessages.hiddenCharacters));

export const reportInputSchema = z.strictObject({
  title: z
    .string()
    .trim()
    .refine((value) => value !== '', { ...says(reportMessages.title), abort: true })
    .refine((value) => value.length <= 120, { ...says(reportMessages.titleTooLong), abort: true })
    .refine((value) => !HIDDEN.test(value), says(reportMessages.hiddenCharacters)),
  dueOn: z.iso.date(),
});

export type ReportInput = z.input<typeof reportInputSchema>;

/** A report's text, which goes on the application's messages with its title above it. */
export const reportSubmissionSchema = z.strictObject({
  body: writing(1800, 'body', 'bodyTooLong'),
});

export type ReportSubmission = z.input<typeof reportSubmissionSchema>;

/** Why a report goes back, which the applicant reads as a message from the funder. */
export const reportReturnSchema = z.strictObject({
  reason: writing(1500, 'reason', 'reasonTooLong'),
});

export type ReportReturn = z.input<typeof reportReturnSchema>;

/** A report as the applicant sees it. */
export const applicantReportSchema = z.object({
  id: idSchema,
  title: z.string(),
  dueOn: z.iso.date(),
  state: reportStateSchema,
  step: ladderStepSchema,
  submittedAt: z.iso.datetime().nullable(),
});

export type ApplicantReport = z.infer<typeof applicantReportSchema>;

/** A report as staff see it on an application: with the text last sent, when there is one. */
export const reportSchema = applicantReportSchema.extend({
  daysLate: z.int(),
  reminders: z.int(),
  remindedAt: z.iso.datetime().nullable(),
  body: z.string().nullable(),
  reviewedAt: z.iso.datetime().nullable(),
});

export type Report = z.infer<typeof reportSchema>;

export const reportListSchema = z.object({ reports: z.array(reportSchema) });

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

const submission = z.strictObject({ submissionId: idSchema });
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

export const submitReport = defineRoute({
  ...mine,
  method: 'POST',
  idempotent: true,
  path: '/portal/applications/:applicationId/progress-reports/:reportId/submission',
  summary: 'Send the funder a progress report, as a message on the application',
  params: applicationReport,
  body: reportSubmissionSchema,
  responses: { 200: applicantReportSchema },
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
  submitReport,
} as const;
