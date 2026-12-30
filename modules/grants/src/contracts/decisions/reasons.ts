// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Why an application was not funded, as an organisation words it (ADR 0115).
// The list is the organisation's own: it renames, adds, orders and switches
// off reasons, and a tenant that has saved nothing has what ships. A
// decision keeps the reasons' keys, so renaming one renames it everywhere,
// and one that a decision gives is switched off rather than removed. Reasons
// are for staff. What the applicant is told is the decision's feedback.

import { idSchema } from '@pixel-scientists/domain';
import { catalogueParams, inOurWords, LANGUAGE } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

/** The most reasons one decision gives. */
export const MAX_REASONS = 10;

/** The most reasons an organisation's list holds. */
export const MAX_REASONS_LISTED = 40;

/** The most characters of feedback on one decision. */
export const MAX_FEEDBACK = 3000;

/** The most characters of why released feedback was corrected. */
export const MAX_WHY = 500;

export const decisionReasonMessages = {
  label: 'Give the reason a name.',
  labelTooLong: 'Keep the name to 100 characters or fewer.',
  aboutTooLong: 'Keep this to 200 characters or fewer.',
  hidden: 'Remove hidden characters.',
  labelOnce: 'Two reasons have this name. Give each its own.',
  one: 'Keep at least one reason.',
  tooMany: `Keep the list to ${String(MAX_REASONS_LISTED)} reasons or fewer.`,
  chosen: `Choose up to ${String(MAX_REASONS)} reasons.`,
  feedbackTooLong: 'Keep the feedback to 3,000 characters or fewer.',
  why: 'Say why it is changing.',
  whyTooLong: 'Keep this to 500 characters or fewer.',
} as const;

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
/** The same, except a line break. */
const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

const words = (max: number, tooLong: string) =>
  z
    .string()
    .trim()
    .refine((value) => value.length <= max, { ...inOurWords(tooLong), abort: true })
    .refine((value) => !HIDDEN.test(value), inOurWords(decisionReasonMessages.hidden));

/** What a decision keeps of a reason: a word that ships, or the id a new one was given. */
export const reasonKeySchema = z.string().regex(/^[a-z0-9_-]{1,40}$/);

export const decisionReasonSchema = z.strictObject({
  key: reasonKeySchema,
  label: words(100, decisionReasonMessages.labelTooLong).refine(
    (value) => value !== '',
    inOurWords(decisionReasonMessages.label),
  ),
  /** One line under the name, where somebody chooses between them. */
  about: words(200, decisionReasonMessages.aboutTooLong),
  used: z.boolean(),
});

export type DecisionReason = z.infer<typeof decisionReasonSchema>;

const ships = (key: string, label: string, about: string): DecisionReason => ({
  key,
  label,
  about,
  used: true,
});

export const shippedDecisionReasons: readonly DecisionReason[] = [
  ships('not_eligible', 'Not eligible', 'It did not meet the rules for this programme.'),
  ships('outside_aims', 'Outside our aims', 'Eligible, but not what this programme is for.'),
  ships(
    'others_stronger',
    'Other applications were stronger',
    'A good application in a full round.',
  ),
  ships('money_ran_out', 'Not enough money in this round', 'We would have funded it with more.'),
  ships('need_unclear', 'The need was not clear', 'It did not show who needs this, or why.'),
  ships('plan_unclear', 'The plan was not clear', 'We could not tell what would be done, or how.'),
  ships(
    'budget_unclear',
    'The budget was not clear',
    'The costs did not add up, or were not explained.',
  ),
  ships('organisation', 'Concerns about the organisation', 'Its finances, governance or policies.'),
  ships('other', 'Something else', 'Say what in the notes on the application.'),
];

export const decisionReasonsInputSchema = z.strictObject({
  reasons: z
    .array(decisionReasonSchema)
    .min(1, inOurWords(decisionReasonMessages.one))
    .max(MAX_REASONS_LISTED, inOurWords(decisionReasonMessages.tooMany))
    .superRefine((given, context) => {
      const keys = new Set<string>();
      const labels = new Set<string>();
      given.forEach(({ key, label }, index) => {
        const name = label.toLocaleLowerCase(LANGUAGE);
        if (keys.has(key) || labels.has(name)) {
          context.addIssue({
            code: 'custom',
            path: [index, 'label'],
            message: decisionReasonMessages.labelOnce,
            params: catalogueParams,
          });
        }
        keys.add(key);
        labels.add(name);
      });
    }),
});

export type DecisionReasonsInput = z.input<typeof decisionReasonsInputSchema>;

export const savedDecisionReasonsSchema = z.object({
  /** In the order they are offered. `given` is how many decisions give it: one that any gives cannot be removed. */
  reasons: z.array(decisionReasonSchema.extend({ given: z.int() })),
  /** When they were last saved; null while they are what ships. */
  updatedAt: z.iso.datetime().nullable(),
});

export type SavedDecisionReasons = z.infer<typeof savedDecisionReasonsSchema>;

/** The reasons for one decision: each once, and none for an award. */
export const reasonsGivenSchema = z
  .array(reasonKeySchema)
  .max(MAX_REASONS, inOurWords(decisionReasonMessages.chosen))
  .refine((keys) => new Set(keys).size === keys.length, inOurWords(decisionReasonMessages.chosen));

const prose = (max: number, tooLong: string) =>
  z
    .string()
    .overwrite((value) => value.replace(/\r\n?/g, '\n'))
    .trim()
    .refine((value) => value.length <= max, { ...inOurWords(tooLong), abort: true })
    .refine((value) => !HIDDEN_IN_TEXT.test(value), inOurWords(decisionReasonMessages.hidden));

/** What the applicant is told once the decision is released. Empty means nothing. */
export const feedbackSchema = prose(MAX_FEEDBACK, decisionReasonMessages.feedbackTooLong);

/** What a released decision's feedback should say, and why it is changing (migration 0587). */
export const feedbackCorrectionInputSchema = z.strictObject({
  /** Empty takes it away. */
  feedback: feedbackSchema,
  /** For staff: the portal never shows it. */
  why: prose(MAX_WHY, decisionReasonMessages.whyTooLong).refine(
    (value) => value !== '',
    inOurWords(decisionReasonMessages.why),
  ),
});

export type FeedbackCorrectionInput = z.infer<typeof feedbackCorrectionInputSchema>;

/** The changes to a decision's feedback since its release, newest first. */
export const feedbackCorrectionsSchema = z.object({
  corrections: z.array(
    z.object({
      id: idSchema,
      correctedAt: z.iso.datetime(),
      /** Null for somebody no longer here. */
      correctedBy: z.string().nullable(),
      why: z.string(),
      /** What it said until then; empty where it said nothing. */
      before: z.string(),
    }),
  ),
});

export type FeedbackCorrections = z.infer<typeof feedbackCorrectionsSchema>;

/** One programme, one round, or every decision where neither is given. */
export const reasonFiguresQuerySchema = z.strictObject({
  programmeId: idSchema.optional(),
  roundId: idSchema.optional(),
});

/**
 * What the reasons add up to, over every decision that is not an award, in
 * one programme or round or across them all. A decision may give several
 * reasons, so the counts can come to more than `decided`.
 */
export const reasonFiguresSchema = z.object({
  /** Decisions that are not awards. */
  decided: z.int(),
  /** Those of them that give no reason. */
  withoutReason: z.int(),
  /** Those of them with feedback for the applicant. */
  withFeedback: z.int(),
  /** The most given first. A reason no decision gives is left out. */
  reasons: z.array(
    z.object({
      key: reasonKeySchema,
      label: z.string(),
      declined: z.int(),
      waitlisted: z.int(),
    }),
  ),
});

export type ReasonFigures = z.infer<typeof reasonFiguresSchema>;
