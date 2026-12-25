// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Answers kept to use again. A newer version sits beside the old, so a bid
// can say which one it started from.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { finderMessages, says } from './messages.ts';
import {
  choice,
  cursorSchema,
  dateSchema,
  line,
  nameSchema,
  optionalLine,
  paragraphs,
  timestampSchema,
} from './schemas.ts';

const count = z.int().min(0);

export const answerSummarySchema = z.strictObject({
  id: idSchema,
  title: z.string(),
  topic: nameSchema.nullable(),
  words: count,
  reviewOn: dateSchema.nullable(),
  reviewDue: z.boolean(),
  archived: z.boolean(),
  /** How many bids have started an answer from it. */
  usedIn: count,
  /** When what it says last changed. */
  writtenAt: timestampSchema,
});
export type AnswerSummary = z.infer<typeof answerSummarySchema>;

export const answerVersionSchema = z.strictObject({
  id: idSchema,
  number: z.int().min(1),
  body: z.string(),
  by: z.string().nullable(),
  at: timestampSchema,
});
export const answerSchema = z.strictObject({
  ...answerSummarySchema.shape,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  /** Newest first. */
  versions: z.array(answerVersionSchema).min(1),
  bids: z.array(z.strictObject({ ...nameSchema.shape, version: z.int().min(1) })),
});
export type Answer = z.infer<typeof answerSchema>;

export const answerInputSchema = z.strictObject({
  title: line(200, finderMessages.answerTitle),
  topicId: idSchema.nullable(),
  reviewOn: dateSchema.nullable(),
  body: paragraphs(20_000).refine((value) => value !== '', says(finderMessages.answerBody)),
});
export type AnswerInput = z.infer<typeof answerInputSchema>;
export const answerUpdateSchema = z.strictObject({
  ...answerInputSchema.shape,
  archived: z.boolean(),
});
export type AnswerUpdate = z.infer<typeof answerUpdateSchema>;

export const answerShows = ['current', 'review', 'archived'] as const;
export const answersQuerySchema = z.strictObject({
  search: optionalLine(100).optional(),
  topic: idSchema.optional(),
  show: choice(answerShows, finderMessages.choice).optional(),
  cursor: cursorSchema.optional(),
});
export type AnswersQuery = z.infer<typeof answersQuerySchema>;
export const answerListSchema = z.strictObject({
  items: z.array(answerSummarySchema),
  total: count,
  nextCursor: cursorSchema.nullable(),
});
export type AnswerList = z.infer<typeof answerListSchema>;

export const materialQuerySchema = z.strictObject({ search: optionalLine(100).optional() });
export type MaterialQuery = z.infer<typeof materialQuerySchema>;
/** What there is to start an answer from: kept answers, and what the organisation's profile says. */
export const materialSchema = z.strictObject({
  answers: z.array(
    z.strictObject({
      versionId: idSchema,
      title: z.string(),
      topic: z.string().nullable(),
      body: z.string(),
      reviewDue: z.boolean(),
    }),
  ),
  /** Null where the Organisation Profile is off or empty. */
  profile: z.array(z.strictObject({ label: z.string(), text: z.string() })).nullable(),
});
export type Material = z.infer<typeof materialSchema>;
