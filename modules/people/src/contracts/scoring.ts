// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A panel member's own scoring, and the vacancy's scores side by side. The
// panel's view of a candidate carries no name unless the job is not blind or
// its shortlisting has finished, and nobody sees another's scores for a
// candidate before they have sent their own. The averages put nobody in an
// order that decides anything: a member moves each candidate.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import {
  answersShownSchema,
  documentSchema,
  scoreLineSchema,
  sheetSchema,
  stageLabelSchema,
  steps,
} from './candidates.ts';
import { peopleMessages, says } from './messages.ts';
import { countSchema, namedSchema, paragraphs, timestampSchema } from './schemas.ts';
import { questionSchema } from './vacancies.ts';

/** Where the caller's scores for a candidate stand. `enough`: others have given all the job asks for. */
const standings = ['to_do', 'started', 'enough', 'sent'] as const;

export type SheetStanding = (typeof standings)[number];

/** The caller's scoring for one vacancy at one step. */
export const myScoringSchema = z.object({
  vacancy: namedSchema,
  step: z.enum(steps),
  closesAt: timestampSchema.nullable(),
  blind: z.boolean(),
  /** Whether scores may still be sent. */
  open: z.boolean(),
  candidates: z.array(
    z.object({
      id: idSchema,
      number: z.int(),
      name: z.string().nullable(),
      standing: z.enum(standings),
      /** When their interview is, at the interview step. */
      startsAt: timestampSchema.nullable(),
    }),
  ),
});

export type MyScoring = z.infer<typeof myScoringSchema>;

export const myScoringListSchema = z.object({ scoring: z.array(myScoringSchema) });

export type MyScoringList = z.infer<typeof myScoringListSchema>;

export const scoringPageSchema = z.object({
  id: idSchema,
  number: z.int(),
  name: z.string().nullable(),
  vacancy: namedSchema,
  step: z.enum(steps),
  stage: stageLabelSchema,
  blind: z.boolean(),
  open: z.boolean(),
  message: z.string(),
  answers: answersShownSchema.nullable(),
  documents: z.array(documentSchema),
  scoreWords: z.array(z.string()),
  criteria: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      guidance: z.string(),
      essential: z.boolean(),
      weight: z.int(),
    }),
  ),
  /** The questions everyone is asked, at the interview step. */
  questions: z.array(questionSchema),
  mine: z.object({
    sentAt: timestampSchema.nullable(),
    scores: z.array(scoreLineSchema),
    comment: z.string(),
  }),
  /** The rest of the panel's, once the caller has sent their own. */
  others: z.array(sheetSchema),
  /** The next candidate the caller has still to score at this step, or null. */
  nextId: idSchema.nullable(),
  /** When the caller's own scores last changed. */
  updatedAt: timestampSchema,
});

export type ScoringPage = z.infer<typeof scoringPageSchema>;

export const sheetInputSchema = z.strictObject({
  scores: z
    .array(
      z
        .strictObject({
          criterionId: idSchema,
          score: z.int().min(0).max(10).nullable(),
          note: paragraphs(1000),
        })
        .refine(({ score, note }) => score !== null || note === '', {
          ...says(peopleMessages.noteScore),
          path: ['score'],
        }),
    )
    .max(30)
    .refine(
      (scores) => new Set(scores.map(({ criterionId }) => criterionId)).size === scores.length,
      says(peopleMessages.score),
    ),
  comment: paragraphs(2000),
  /** False to save for later; true to send, which fixes them. */
  send: z.boolean(),
});

export type SheetInput = z.infer<typeof sheetInputSchema>;

/** Every candidate at a step, criterion by criterion. */
export const scoreBoardSchema = z.object({
  step: z.enum(steps),
  scoreWords: z.array(z.string()),
  scorersNeeded: z.int(),
  criteria: z.array(z.object({ id: idSchema, name: z.string(), weight: z.int() })),
  /** Whether names are hidden from the reader. */
  hidden: z.boolean(),
  candidates: z.array(
    z.object({
      id: idSchema,
      number: z.int(),
      name: z.string().nullable(),
      stage: stageLabelSchema,
      scored: countSchema,
      /** False while the reader has their own scores to send first. */
      shown: z.boolean(),
      averages: z.array(z.number().nullable()),
      average: z.number().nullable(),
      /** The gap between the highest and lowest scorer, to talk over. */
      spread: z.number().nullable(),
    }),
  ),
});

export type ScoreBoard = z.infer<typeof scoreBoardSchema>;
