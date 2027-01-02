// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sending a submitted application back to its applicant for changes (issue
// 181, migration 0300). Staff with `grants.applications.triage` send one
// back with a reason, which the applicant reads as a message from the funder
// and is emailed about; the application stays submitted and in its stage,
// and its answers and files open to the applicant again until they send
// their changes, or staff take the request back. One request is open at a
// time. Each request keeps the stable ids of the questions whose answers
// changed (architecture rule 7), and staff read what each said before the
// change and after it, as they may see it (migration 0610).
//
// Staff read the requests with `grants.applications.read`; the reason is the
// message on the application's thread, so reading it is a read of the
// thread, as the messages routes record.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute, projectedAnswersSchemas } from '@pixel-scientists/domain/api';
import { inOurWords } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { attachmentViewSchema } from '../attachments/answers.ts';
import { memberRefSchema } from './answers.ts';

export const revisionMessages = {
  reason: 'Say what the applicant needs to change.',
  reasonTooLong: 'Keep the reason to 1,500 characters or fewer.',
  hiddenCharacters: 'Remove hidden characters from the reason.',
  notSubmitted: 'Only a submitted application can be sent back for changes.',
  decided:
    'This application has a released decision, so it can no longer be sent back for changes.',
  alreadyOpen: 'This application is already with the applicant for changes.',
  notOpen: 'This application is not with the applicant for changes.',
  applicantNotOpen:
    'This application has not been sent back to you for changes, so you cannot send changes.',
} as const;

export type RevisionMessage = (typeof revisionMessages)[keyof typeof revisionMessages];

const says = (message: RevisionMessage) => inOurWords(message);

const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** Why the application goes back, which the applicant reads as a message from the funder. */
export const revisionRequestSchema = z.strictObject({
  reason: z
    .string()
    .trim()
    .refine((value) => value !== '', { ...says(revisionMessages.reason), abort: true })
    .refine((value) => value.length <= 1500, {
      ...says(revisionMessages.reasonTooLong),
      abort: true,
    })
    .refine((value) => !HIDDEN_IN_TEXT.test(value), says(revisionMessages.hiddenCharacters)),
});

export type RevisionRequest = z.input<typeof revisionRequestSchema>;

/** How a request ended: the applicant sent their changes, or staff took it back. */
export const revisionClosings = {
  resubmitted: 'Changes sent',
  cancelled: 'Taken back',
} as const;

export type RevisionClosing = keyof typeof revisionClosings;

export const revisionClosingSchema = z.enum(
  Object.keys(revisionClosings) as [RevisionClosing, ...RevisionClosing[]],
);

/** One request for changes, as staff see it. */
export const revisionSchema = z.object({
  id: idSchema,
  requestedAt: z.iso.datetime(),
  requestedBy: memberRefSchema,
  /** What the applicant was told: the message on the application's thread. */
  message: z.string(),
  answersVersionBefore: z.int(),
  /** The stable ids of the questions whose answers changed, with their labels where known. */
  changedFields: z.array(z.object({ id: z.string(), label: z.string().nullable() })),
  closing: revisionClosingSchema.nullable(),
  closedAt: z.iso.datetime().nullable(),
  closedBy: memberRefSchema.nullable(),
  answersVersionAfter: z.int().nullable(),
  /**
   * Once closed, what those questions said before the change and after it, and the files either
   * names. Absent for a request made before the earlier answers were kept.
   */
  answers: z
    .object({
      before: projectedAnswersSchemas.staff,
      after: projectedAnswersSchemas.staff,
      files: z.array(attachmentViewSchema),
    })
    .optional(),
  /**
   * Taken back with changes the applicant had not sent. `after` is then those changes, which are
   * not part of the submission. Absent when there were none, or when they went into it, as they did
   * before v1.2.4.
   */
  unsent: z.literal(true).optional(),
});

export type Revision = z.infer<typeof revisionSchema>;

/** Every request on one application, the latest first, and the one still open. */
export const revisionListSchema = z.object({
  open: revisionSchema.nullable(),
  revisions: z.array(revisionSchema),
});

export type RevisionList = z.infer<typeof revisionListSchema>;

/** An open request as the applicant sees it: when. The reason is in their messages. */
export const applicantRevisionSchema = z.object({ requestedAt: z.iso.datetime() });

export type ApplicantRevision = z.infer<typeof applicantRevisionSchema>;

const staff = { audience: 'console', module: 'grants', scope: 'tenant' } as const;
const submission = z.strictObject({ submissionId: idSchema });

export const listRevisions = defineRoute({
  ...staff,
  permission: 'grants.applications.read',
  method: 'GET',
  path: '/console/submissions/:submissionId/revisions',
  summary: 'Read every time a submission was sent back for changes, the latest first',
  params: submission,
  responses: { 200: revisionListSchema },
});

export const requestRevision = defineRoute({
  ...staff,
  permission: 'grants.applications.triage',
  method: 'POST',
  idempotent: true,
  path: '/console/submissions/:submissionId/revisions',
  summary: 'Send a submission back to its applicant for changes, with the reason as a message',
  params: submission,
  body: revisionRequestSchema,
  responses: { 200: revisionListSchema },
});

export const cancelRevision = defineRoute({
  ...staff,
  permission: 'grants.applications.triage',
  method: 'POST',
  path: '/console/submissions/:submissionId/revisions/:revisionId/cancel',
  summary: 'Take back a request for changes the applicant has not answered',
  params: z.strictObject({ submissionId: idSchema, revisionId: idSchema }),
  responses: { 200: revisionListSchema },
});

export const revisionRoutes = { listRevisions, requestRevision, cancelRevision } as const;
