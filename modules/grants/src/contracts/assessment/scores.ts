// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A reviewer's scores against a stage's rubric: one per criterion, inside
// the criterion's scale, which the server checks. The comment is the
// reviewer's own words about the application.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { MAX_CRITERIA, MAX_QUESTIONS } from '../programme/inputs.ts';
import { programmeMessages, says } from '../programme/messages.ts';
import { paragraphs } from '../programme/text.ts';

/** A score as saved. `comment` is empty when there is none. */
export const scoreSchema = z.object({
  criterionId: idSchema,
  score: z.int(),
  comment: z.string(),
});

export type Score = z.infer<typeof scoreSchema>;

/** A reviewer's answer in words to one of the stage's questions. Never scored. */
export const replySchema = z.object({ questionId: idSchema, text: z.string() });

export type Reply = z.infer<typeof replySchema>;

/** The lowest and highest any rubric's scale allows; each criterion has its own scale within them. */
const scoreValueSchema = z.int().min(0).max(10);

/**
 * The reviewer's scores as they stand, which replace those saved: a
 * criterion left out has no score. Each criterion once.
 */
export const scoresInputSchema = z.strictObject({
  scores: z
    .array(
      z.strictObject({
        criterionId: idSchema,
        score: scoreValueSchema,
        comment: paragraphs(2000).default(''),
      }),
    )
    .max(MAX_CRITERIA)
    .refine(
      (scores) => new Set(scores.map((score) => score.criterionId)).size === scores.length,
      says(programmeMessages.listedOnce),
    ),
  /**
   * The answers in words as they stand, which replace those saved: a
   * question left out has no answer. Left out entirely, the saved answers
   * stay as they are.
   */
  replies: z
    .array(z.strictObject({ questionId: idSchema, text: paragraphs(5000) }))
    .max(MAX_QUESTIONS)
    .refine(
      (replies) => new Set(replies.map((reply) => reply.questionId)).size === replies.length,
      says(programmeMessages.listedOnce),
    )
    .optional(),
  /**
   * The mark of the rubric the scores were given on, as the review was read
   * with. Submitting is refused where the rubric has changed since, and so is
   * saving a review's first scores. Left out, it is not checked.
   */
  rubric: z.string().max(64).optional(),
});

export type ScoresInput = z.infer<typeof scoresInputSchema>;
