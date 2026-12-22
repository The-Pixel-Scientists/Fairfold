// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the console's submission routes accept. Filters name only fields
// every member with `grants.applications.read` sees on every submission, and
// never an answer, so nobody can filter on what their projection hides
// (ADR 0004). Unknown keys, answer field ids among them, are refused.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { eligibilityOutcomeSchema, submissionStatusSchema } from '../applications/lists.ts';
import { outcomeSchema } from '../programme/lists.ts';
import { programmeMessages, says } from '../programme/messages.ts';
import { submissionCursorSchema } from './answers.ts';

/** What the list can be ordered by: the columns with a sortable heading. */
export const submissionSorts = ['organisation', 'round', 'stage', 'submitted'] as const;

export type SubmissionSort = (typeof submissionSorts)[number];

/** Every filter is optional, and these are the only keys. `eligibility` is the latest recorded check. */
export const submissionQuerySchema = z.strictObject({
  programmeId: idSchema.optional(),
  roundId: idSchema.optional(),
  stageId: idSchema.optional(),
  status: submissionStatusSchema.optional(),
  eligibility: eligibilityOutcomeSchema.optional(),
  late: z.stringbool().optional(),
  /**
   * The outcome of the decision sent to the applicant, or `none` for those
   * with no decision sent yet (#245).
   */
  outcome: z.union([outcomeSchema, z.literal('none')]).optional(),
  /** Words in the applicant's name, an organisation identifier, or a reference from an import (#245). */
  q: z.string().trim().max(100).optional(),
  /** One organisation's submissions, for its record in CRM. */
  organisationId: idSchema.optional(),
  /** The submissions one person made as the applicant, for their record in CRM. */
  applicantPersonId: idSchema.optional(),
  /** The order, the latest submitted first when left out. */
  sort: z.enum(submissionSorts).optional(),
  /** Ascending when left out and a `sort` is given. */
  dir: z.enum(['asc', 'desc']).optional(),
  cursor: submissionCursorSchema.optional(),
});

export type SubmissionQuery = z.infer<typeof submissionQuerySchema>;

/** The most submissions one move takes. */
export const MAX_STAGE_MOVE = 200;

/**
 * Submissions to move into a stage of their own round, all or none: if any
 * is withdrawn, not found, or in another round, none moves.
 */
export const stageMoveInputSchema = z.strictObject({
  submissionIds: z
    .array(idSchema)
    .min(1)
    .max(MAX_STAGE_MOVE)
    .refine((ids) => new Set(ids).size === ids.length, says(programmeMessages.listedOnce)),
});

export type StageMoveInput = z.infer<typeof stageMoveInputSchema>;
