// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the programme set-up routes answer. These are staff answers only:
// the portal reads programmes and rounds through its own contracts (S06-04),
// which never reuse these (ADR 0004).

import { idSchema } from '@pixel-scientists/domain';
import { moneySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import {
  budgetRequestSchema,
  countriesRequestSchema,
  latePolicySchema,
  programmeKindSchema,
  programmeStatusSchema,
  reviewKindSchema,
} from './lists.ts';
import { templatePurposeSchema } from './templates.ts';

export const programmeSchema = z.object({
  id: idSchema,
  title: z.string(),
  summary: z.string(),
  description: z.string(),
  status: programmeStatusSchema,
  /** A grant programme, a prize or a staged challenge. Absent from a server older than migration 0218, which is a grant programme. */
  kind: programmeKindSchema.default('grant'),
  /** Applications started and not sent, across its rounds. Given for one programme, and absent when there are none. */
  draftsStarted: z.int().optional(),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: z.iso.datetime(),
});

export type Programme = z.infer<typeof programmeSchema>;

/**
 * Opening and closing are local to `timeZone`, the zone they were entered
 * in, in the form roundInputSchema takes: `2027-02-02T09:00`.
 */
export const roundSchema = z.object({
  id: idSchema,
  programmeId: idSchema,
  title: z.string(),
  opensAt: z.string(),
  closesAt: z.string(),
  timeZone: z.string(),
  budget: moneySchema,
  awardMinimum: moneySchema,
  awardMaximum: moneySchema,
  latePolicy: latePolicySchema,
  /** Days before its due date that a progress report is due soon (migration 0133). */
  reportDueSoonDays: z.int(),
  /** Days late that a progress report is escalated. */
  reportEscalateAfterDays: z.int(),
  /** Whether applicants give a project budget with their application (migration 0192). */
  budgetRequest: budgetRequestSchema,
  /** Whether applicants give their countries of work and benefit (migration 0197). */
  countriesRequest: countriesRequestSchema,
  /** Applications started and not sent. Given for one round, and absent when there are none. */
  draftsStarted: z.int().optional(),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: z.iso.datetime(),
});

export type Round = z.infer<typeof roundSchema>;

/** A programme's rounds, the latest opening first. */
export const roundListSchema = z.object({ rounds: z.array(roundSchema) });

export type RoundList = z.infer<typeof roundListSchema>;

/** Programmes by title, each with its rounds, so a list can show the current one. */
export const programmeListSchema = z.object({
  programmes: z.array(
    programmeSchema
      .omit({ description: true, updatedAt: true })
      .extend({ rounds: z.array(roundSchema) }),
  ),
});

export type ProgrammeList = z.infer<typeof programmeListSchema>;

/** Its id is what scores refer to. */
export const criterionSchema = z.object({
  id: idSchema,
  label: z.string(),
  guidance: z.string(),
  weight: z.int(),
  scaleMin: z.int(),
  scaleMax: z.int(),
  /**
   * What each score means, from the lowest up: one for every score on the
   * scale, empty where nobody has described it. Absent when none is.
   */
  scoreWords: z.array(z.string()).optional(),
});

export type Criterion = z.infer<typeof criterionSchema>;

/** A question reviewers answer in words. Its id is what answers refer to. */
export const reviewQuestionSchema = z.object({
  id: idSchema,
  label: z.string(),
  guidance: z.string(),
  required: z.boolean(),
});

export type ReviewQuestion = z.infer<typeof reviewQuestionSchema>;

/**
 * A kind of review the funder named itself, by its key, with its name now.
 * The five defaults are never in this list: their words are the wording's.
 */
export const reviewKindNameSchema = z.object({
  key: z.string(),
  name: z.string(),
  /** When it was last named (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type ReviewKindName = z.infer<typeof reviewKindNameSchema>;

export const reviewKindNameListSchema = z.object({ kinds: z.array(reviewKindNameSchema) });

export type ReviewKindNameList = z.infer<typeof reviewKindNameListSchema>;

/**
 * A stage and its rubric's criteria, in order; none when it has no rubric.
 * `position` counts from 1. `reviewKind` is the kind of review its rubric is
 * for, and `reviewsDueOn` the date its reviews are due, if it has one.
 */
export const stageSchema = z.object({
  id: idSchema,
  name: z.string(),
  position: z.int(),
  reviewKind: reviewKindSchema,
  reviewsDueOn: z.iso.date().nullable(),
  criteria: z.array(criterionSchema),
  /** Questions answered in words. Absent from an older server, which has none. */
  questions: z.array(reviewQuestionSchema).optional(),
  /** The funder's name for its own kind of review; null or absent for a default kind. */
  reviewKindName: z.string().nullable().optional(),
  /**
   * How many reviews at the stage have a score saved, whether submitted or
   * still under way. From the first, its criteria keep their weights, scales
   * and score descriptions. Absent when none has.
   */
  scoredReviews: z.int().optional(),
  /** Whether scores here are adjusted for reviewers who mark high or low. Absent when they are not. */
  adjustScores: z.boolean().optional(),
  /** When the stage or its rubric last changed, which a save of the rubric sends back (ADR 0089). Absent from an older server. */
  updatedAt: z.iso.datetime().optional(),
});

export type Stage = z.infer<typeof stageSchema>;

/** A round's stages in order. */
export const stageListSchema = z.object({
  stages: z.array(stageSchema),
  /** When any of them last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type StageList = z.infer<typeof stageListSchema>;

/** A rubric another stage uses, to start a new one from. */
export const usedRubricSchema = z.object({
  stage: z.object({ id: idSchema, name: z.string() }),
  round: z.object({ id: idSchema, title: z.string() }),
  programme: z.object({ id: idSchema, title: z.string() }),
  criteria: z.array(criterionSchema),
  questions: z.array(reviewQuestionSchema),
});

export type UsedRubric = z.infer<typeof usedRubricSchema>;

/** The funder's rubrics, those of the latest rounds first. */
export const usedRubricListSchema = z.object({
  rubrics: z.array(usedRubricSchema),
  /** Whether there are older ones that the list has no room for. */
  more: z.boolean(),
});

export type UsedRubricList = z.infer<typeof usedRubricListSchema>;

/** A template's latest version. Until the server records purposes (S12-53), none reads as a service email. */
export const emailTemplateSchema = z.object({
  /** The version's id, for sending a test of it; null for Fairfold's own words, never saved. */
  id: idSchema.nullable(),
  subject: z.string(),
  body: z.string(),
  purpose: templatePurposeSchema.optional(),
  version: z.int(),
});

export const emailTemplatesSchema = z.object({
  accepted: emailTemplateSchema,
  waitlisted: emailTemplateSchema,
  declined: emailTemplateSchema,
  /** When a version of any of the three was last saved (ADR 0089): null before the first. Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().nullable().optional(),
});

export type EmailTemplates = z.infer<typeof emailTemplatesSchema>;
