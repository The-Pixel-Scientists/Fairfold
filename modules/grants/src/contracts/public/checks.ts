// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which of a tenant's open rounds fit, before signing in (ADR 0116). The API
// publishes each open round's rules through `grants.public_round_checks(slug)`
// and the visitor's browser compares them with what the visitor types. No
// answer is ever sent: there is no route here that takes one.
//
// It is a guide. A question the form asks only of some applicants is not
// here, so the form may still stop someone this says fits.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { slugSchema, type Money } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { roundApplicants, type RoundApplicants } from '../programme/entry.ts';
import { isInPlaces, isPostcodePlace, MAX_AREA_POSTCODES } from './postcodes.ts';
import {
  MAX_PUBLIC_ELIGIBILITY_ITEMS,
  MAX_PUBLIC_ROUNDS,
  publicEligibilityItemSchema,
} from './schemas.ts';

/** The most characters of words for where a programme funds. */
export const MAX_AREA_WORDS = 200;

/** An eligibility question every applicant is asked, with the answers that stop someone. */
export const publicCheckQuestionSchema = publicEligibilityItemSchema.extend({
  answers: z
    .array(z.strictObject({ label: z.string().min(1).max(200), stops: z.boolean() }))
    .min(2)
    .max(100),
});

export type PublicCheckQuestion = z.infer<typeof publicCheckQuestionSchema>;

export const publicRoundCheckSchema = z.strictObject({
  roundId: idSchema,
  applicants: z.enum(roundApplicants),
  /** Where the programme funds. Empty words say nothing, and no postcodes means the check asks for none. */
  area: z.strictObject({
    words: z.string().max(MAX_AREA_WORDS),
    postcodes: z.array(z.string().refine(isPostcodePlace)).max(MAX_AREA_POSTCODES),
  }),
  questions: z.array(publicCheckQuestionSchema).max(MAX_PUBLIC_ELIGIBILITY_ITEMS),
});

export type PublicRoundCheck = z.infer<typeof publicRoundCheckSchema>;

/** In the order of the open rounds. */
export const publicRoundCheckListSchema = z.strictObject({
  checks: z.array(publicRoundCheckSchema).max(MAX_PUBLIC_ROUNDS),
});

export type PublicRoundCheckList = z.infer<typeof publicRoundCheckListSchema>;

export const listPublicRoundChecks = defineRoute({
  audience: 'public',
  module: 'grants',
  permission: null,
  scope: null,
  method: 'GET',
  path: '/public/tenants/:slug/round-checks',
  summary: "List what each of an active tenant's open rounds checks, for a visitor to compare",
  params: z.strictObject({ slug: slugSchema }),
  responses: { 200: publicRoundCheckListSchema },
});

/** Two rounds ask the same question when its words and its answers are the same, whichever answers stop someone. */
export const questionKey = ({ label, answers }: PublicCheckQuestion) =>
  JSON.stringify([label, ...answers.map((answer) => answer.label)]);

/** What a visitor has said so far. Anything not answered is left out or null. */
export interface FitAnswers {
  readonly applicant: RoundApplicants | null;
  /** The amount needed, in minor units of the round's currency, or that what was typed is not one. */
  readonly amountMinor: number | 'unclear' | null;
  /** The part of their postcode before the space. */
  readonly outward: string | null;
  /** Each question's answer by its key: the answer's place in the list. */
  readonly questions: ReadonlyMap<string, number>;
}

/** Why a round does not fit, in the order they are shown. */
export type Misfit =
  | { readonly kind: 'applicants'; readonly takes: RoundApplicants }
  | { readonly kind: 'area'; readonly words: string }
  | { readonly kind: 'tooMuch'; readonly most: Money }
  | { readonly kind: 'tooLittle'; readonly least: Money }
  | { readonly kind: 'question'; readonly explanation: string };

export type Fit =
  | { readonly status: 'no'; readonly why: readonly Misfit[] }
  /** `left` counts what is still to answer. An amount is one only while what was typed is unclear, as it is optional. */
  | { readonly status: 'unknown'; readonly left: number }
  | { readonly status: 'yes' };

/** Whether one open round fits what a visitor has said so far. */
export function checkFit(
  round: { readonly awardMinimum: Money; readonly awardMaximum: Money },
  check: PublicRoundCheck,
  answers: FitAnswers,
): Fit {
  const why: Misfit[] = [];
  let left = 0;

  if (answers.applicant === null) left += 1;
  else if (answers.applicant !== check.applicants) {
    why.push({ kind: 'applicants', takes: check.applicants });
  }

  if (check.area.postcodes.length > 0) {
    if (answers.outward === null) left += 1;
    else if (!isInPlaces(answers.outward, check.area.postcodes)) {
      why.push({ kind: 'area', words: check.area.words });
    }
  }

  const { amountMinor } = answers;
  if (amountMinor === 'unclear') left += 1;
  else if (amountMinor !== null && amountMinor > round.awardMaximum.amountMinor) {
    why.push({ kind: 'tooMuch', most: round.awardMaximum });
  } else if (amountMinor !== null && amountMinor < round.awardMinimum.amountMinor) {
    why.push({ kind: 'tooLittle', least: round.awardMinimum });
  }

  for (const question of check.questions) {
    const chosen = answers.questions.get(questionKey(question));
    const answer = chosen === undefined ? undefined : question.answers[chosen];
    if (answer === undefined) left += 1;
    else if (answer.stops) why.push({ kind: 'question', explanation: question.explanation });
  }

  if (why.length > 0) return { status: 'no', why };
  return left > 0 ? { status: 'unknown', left } : { status: 'yes' };
}
