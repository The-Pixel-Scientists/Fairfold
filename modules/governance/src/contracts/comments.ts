// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a group says to each other, and to the staff who run it, about a
// proposal or a meeting's papers (ADR 0091). The whole group reads each
// comment with its writer's name. None is ever edited.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { governanceMessages, says } from './messages.ts';
import { paragraphs, timestampSchema } from './schemas.ts';

export const MAX_COMMENT = 2000;

export const commentInputSchema = z.strictObject({
  text: paragraphs(MAX_COMMENT).refine((text) => text !== '', says(governanceMessages.comment)),
});
export type CommentInput = z.infer<typeof commentInputSchema>;

export const commentSchema = z.object({
  id: idSchema,
  name: z.string().nullable(),
  /** Written by staff in the console, not by a member of the group. */
  staff: z.boolean(),
  text: z.string(),
  at: timestampSchema,
});
export type GroupComment = z.infer<typeof commentSchema>;

/** As a trustee reads it: whether they wrote it. */
export const trusteeCommentSchema = commentSchema.extend({ own: z.boolean() });

export const meetingCommentsSchema = z.object({
  comments: z.array(commentSchema),
  /** False once the meeting is cancelled or its minutes are approved. */
  open: z.boolean(),
});
export type MeetingComments = z.infer<typeof meetingCommentsSchema>;

const meeting = { params: z.strictObject({ meetingId: idSchema }) } as const;
const staff = { audience: 'console', module: 'governance', scope: 'tenant' } as const;

export const getMeetingComments = defineRoute({
  ...staff,
  ...meeting,
  permission: 'governance.records.read',
  method: 'GET',
  path: '/console/board-meetings/:meetingId/comments',
  summary: "Read what was asked and said about a meeting's papers",
  responses: { 200: meetingCommentsSchema },
});

export const commentOnMeeting = defineRoute({
  ...staff,
  ...meeting,
  permission: 'governance.meetings.manage',
  method: 'POST',
  path: '/console/board-meetings/:meetingId/comments',
  summary: "Answer a question about a meeting's papers, where the whole group can read it",
  body: commentInputSchema,
  responses: { 200: meetingCommentsSchema },
});

export const meetingCommentRoutes = { getMeetingComments, commentOnMeeting } as const;
