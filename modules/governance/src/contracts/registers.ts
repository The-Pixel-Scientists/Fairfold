// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words and rules of the registers (#394, ADR 0069), an organisation's
// own. A risk's score is its likelihood times its impact, each from 1 to 5,
// so it runs from 1 to 25; two scores say where medium and high begin. An
// incident has one of four levels of seriousness. A category or a kind is
// kept on the record as it read at the time, so changing the lists here
// never rewrites an old record.

import { z } from 'zod';

import { governanceMessages, says } from './messages.ts';
import { choice, line, namedSchema, timestampSchema, whole } from './schemas.ts';

export const LEVELS = [1, 2, 3, 4, 5] as const;
export const SEVERITIES = [1, 2, 3, 4] as const;

/** Whether a declared interest warns whoever chooses a reviewer, or stops the choice. */
export const reviewConflictRules = ['warn', 'stop'] as const;
export type ReviewConflictRule = (typeof reviewConflictRules)[number];
export const reviewConflictRuleLabels: Readonly<Record<ReviewConflictRule, string>> = {
  warn: 'Show a warning and let the person choosing decide',
  stop: 'Do not let them be chosen',
};

const unlike = (values: readonly string[]) =>
  new Set(values.map((value) => value.toLowerCase())).size === values.length;

const words = (count: number) =>
  z
    .array(line(40, governanceMessages.words))
    .length(count)
    .refine(unlike, says(governanceMessages.wordsTwice));

const list = z
  .array(line(100, governanceMessages.words))
  .refine(
    (values) => values.length >= 1 && values.length <= 30,
    says(governanceMessages.oneToThirty),
  )
  .refine(unlike, says(governanceMessages.wordsTwice));

export const registerSettingsInputSchema = z
  .strictObject({
    likelihoodWords: words(LEVELS.length),
    impactWords: words(LEVELS.length),
    severityWords: words(SEVERITIES.length),
    mediumFrom: whole(2, 25, governanceMessages.score),
    highFrom: whole(2, 25, governanceMessages.score),
    riskCategories: list,
    policyCategories: list,
    incidentKinds: list,
    riskReviewMonths: whole(1, 24, governanceMessages.months),
    policyReviewMonths: whole(1, 60, governanceMessages.months),
    interestsMonths: whole(1, 36, governanceMessages.months),
    reviewConflictRule: choice(reviewConflictRules, governanceMessages.conflictRule),
  })
  .refine(({ mediumFrom, highFrom }) => highFrom > mediumFrom, {
    ...says(governanceMessages.bands),
    path: ['highFrom'],
  });

export type RegisterSettingsInput = z.infer<typeof registerSettingsInputSchema>;

export const registerSettingsSchema = z.object({
  likelihoodWords: z.array(z.string()),
  impactWords: z.array(z.string()),
  severityWords: z.array(z.string()),
  mediumFrom: z.int(),
  highFrom: z.int(),
  riskCategories: z.array(z.string()),
  policyCategories: z.array(z.string()),
  incidentKinds: z.array(z.string()),
  riskReviewMonths: z.int(),
  policyReviewMonths: z.int(),
  interestsMonths: z.int(),
  reviewConflictRule: z.enum(reviewConflictRules),
});

export type RegisterSettings = z.infer<typeof registerSettingsSchema>;

/** As they are read, with when they were last saved: null until the organisation saves some. */
export const savedRegisterSettingsSchema = registerSettingsSchema.extend({
  updatedAt: timestampSchema.nullable(),
});

export type SavedRegisterSettings = z.infer<typeof savedRegisterSettingsSchema>;

/** What an organisation that has set nothing gets. */
export const registerDefaults: RegisterSettings = {
  likelihoodWords: ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'],
  impactWords: ['Very low', 'Low', 'Medium', 'High', 'Very high'],
  severityWords: ['Minor', 'Moderate', 'Serious', 'Critical'],
  mediumFrom: 6,
  highFrom: 12,
  riskCategories: [
    'Governance',
    'Financial',
    'Operational',
    'Legal and regulatory',
    'Reputation',
    'Safeguarding',
    'People',
    'Technology and data',
  ],
  policyCategories: [
    'Governance',
    'Finance',
    'Grant making',
    'People',
    'Safeguarding',
    'Data protection',
    'Health and safety',
  ],
  incidentKinds: [
    'Fraud or theft',
    'Data breach',
    'Health and safety',
    'Complaint',
    'Loss of money or property',
    'Service failure',
    'Other',
  ],
  riskReviewMonths: 3,
  policyReviewMonths: 12,
  interestsMonths: 12,
  reviewConflictRule: 'warn',
};

/** What a form on a register offers: who may own a record, the open groups, and for an incident the open risks. */
export const registerChoicesSchema = z.object({
  people: z.array(namedSchema),
  boards: z.array(namedSchema),
  risks: z.array(namedSchema),
});
export type RegisterChoices = z.infer<typeof registerChoicesSchema>;

export const riskBands = ['high', 'medium', 'low'] as const;
export type RiskBand = (typeof riskBands)[number];
export const riskBandLabels: Readonly<Record<RiskBand, string>> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

/** Where a score falls, by the organisation's own rule. */
export function riskBand(
  score: number,
  { mediumFrom, highFrom }: Pick<RegisterSettings, 'mediumFrom' | 'highFrom'>,
): RiskBand {
  if (score >= highFrom) return 'high';
  return score >= mediumFrom ? 'medium' : 'low';
}

/** The same day so many months on, or the last day of a shorter month. */
export function addMonths(date: string, months: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, last)))
    .toISOString()
    .slice(0, 10);
}
