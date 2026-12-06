// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Decision records: what a group decided, at a meeting or outside one,
// with the outcome in the organisation's own words and, where a vote was
// taken, how it fell. A decision is corrected or removed until its
// meeting's minutes are approved.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { governanceMessages } from './messages.ts';
import { dateSchema, line, paragraphs, timestampSchema, whole } from './schemas.ts';

/** Offered when recording an outcome. Any other word is as good. */
export const suggestedOutcomes = ['Approved', 'Not approved', 'Deferred', 'Noted'] as const;

const count = whole(0, 500, governanceMessages.votes);

const votesSchema = z.strictObject({ for: count, against: count, abstained: count });

const wording = {
  title: line(200, governanceMessages.decisionTitle),
  text: paragraphs(10_000),
  outcome: line(100, governanceMessages.outcome),
  decidedOn: dateSchema,
  votes: votesSchema.nullable(),
};

/** Recording a decision of a group, at one of its meetings or outside one. */
export const decisionInputSchema = z.strictObject({
  boardId: idSchema,
  meetingId: idSchema.nullable(),
  ...wording,
});

export type DecisionInput = z.infer<typeof decisionInputSchema>;

/** A decision stays with its group and meeting. */
export const decisionUpdateSchema = z.strictObject(wording);

export type DecisionUpdate = z.infer<typeof decisionUpdateSchema>;

export const decisionSchema = z.object({
  id: idSchema,
  boardId: idSchema,
  meetingId: idSchema.nullable(),
  title: z.string(),
  text: z.string(),
  outcome: z.string(),
  decidedOn: dateSchema,
  votes: z.object({ for: z.int(), against: z.int(), abstained: z.int() }).nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Decision = z.infer<typeof decisionSchema>;

/** A group's decisions, latest first. */
export const decisionListSchema = z.object({ decisions: z.array(decisionSchema) });

export type DecisionList = z.infer<typeof decisionListSchema>;
