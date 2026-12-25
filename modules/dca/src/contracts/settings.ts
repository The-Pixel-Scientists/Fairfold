// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's own words for its work, and its rules for buying. An
// entry is archived, never removed, so a record never loses its word. What
// the service itself reads is kept beside the word: where a stage falls in
// a project's life, and whether a cost category counts as a support cost.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { dcaMessages, says } from './messages.ts';
import { amount, issueOf, keyOf, line, paragraphs, timestampSchema, whole } from './schemas.ts';

export const MAX_WORDS = 40;
export const MAX_RULES = 10;
export const DEFAULT_WARN_DAYS = 30;

/** Where a stage falls in a project's life. */
export const phases = ['before', 'during', 'after'] as const;

export type Phase = (typeof phases)[number];

export const phaseLabels: Readonly<Record<Phase, string>> = {
  before: 'Before it starts',
  during: 'Under way',
  after: 'After it finishes',
};

export const wordLists = [
  'kinds',
  'stages',
  'teamRoles',
  'partnerRoles',
  'costCategories',
  'activities',
  'supportKinds',
] as const;

export type WordList = (typeof wordLists)[number];

export const wordListLabels: Readonly<Record<WordList, string>> = {
  kinds: 'Kinds of project',
  stages: 'Stages',
  teamRoles: 'Roles on a team',
  partnerRoles: 'What partners do',
  costCategories: 'Cost categories',
  activities: 'Charitable activities',
  supportKinds: 'Kinds of support to grantees',
};

const word = {
  key: keyOf(dcaMessages.wordKey),
  label: line(80, dcaMessages.wordLabel),
  archived: z.boolean(),
};

export const wordSchema = z.strictObject(word);
export const stageSchema = z.strictObject({ ...word, phase: z.enum(phases) });
export const categorySchema = z.strictObject({
  ...word,
  /** A support cost in the charity SORP's sense, whichever project it is spent on. */
  support: z.boolean(),
});
export const activitySchema = z.strictObject({ ...word, description: paragraphs(500) });

export type Word = z.infer<typeof wordSchema>;
export type Stage = z.infer<typeof stageSchema>;
export type Category = z.infer<typeof categorySchema>;
export type Activity = z.infer<typeof activitySchema>;

const list = <T extends z.ZodType<Word>>(entry: T) =>
  z
    .array(entry)
    .max(MAX_WORDS, says(dcaMessages.wordLimit))
    .superRefine((words, ctx) => {
      if (words.every((entry) => entry.archived)) {
        ctx.addIssue({ code: 'custom', ...issueOf(dcaMessages.wordOpen) });
      }
      for (const read of ['key', 'label'] as const) {
        const seen = new Set<string>();
        words.forEach((entry, index) => {
          const value = entry[read].toLowerCase();
          if (seen.has(value)) {
            ctx.addIssue({
              code: 'custom',
              path: [index, read],
              ...issueOf(dcaMessages.wordOnce),
            });
          }
          seen.add(value);
        });
      }
    });

export const wordsSchema = z.strictObject({
  kinds: list(wordSchema),
  stages: list(stageSchema),
  teamRoles: list(wordSchema),
  partnerRoles: list(wordSchema),
  costCategories: list(categorySchema),
  activities: list(activitySchema),
  supportKinds: list(wordSchema),
});

export type Words = z.infer<typeof wordsSchema>;

/** What a purchase needs once it is worth `fromMinor` or more, in the organisation's own currency. */
export const buyingRuleSchema = z.strictObject({
  fromMinor: amount(dcaMessages.ruleFrom, 0),
  quotes: whole(0, 20, dcaMessages.ruleQuotes),
  /** Whether someone other than whoever asked approves the supplier. */
  approval: z.boolean(),
  /** What else the organisation expects, for whoever is buying to read. */
  note: paragraphs(500),
});

export type BuyingRule = z.infer<typeof buyingRuleSchema>;

export const buyingRulesSchema = z
  .array(buyingRuleSchema)
  .min(1, says(dcaMessages.ruleLimit))
  .max(MAX_RULES, says(dcaMessages.ruleLimit))
  .superRefine((rules, ctx) => {
    rules.forEach((rule, index) => {
      const before = rules[index - 1];
      if (before === undefined ? rule.fromMinor !== 0 : rule.fromMinor <= before.fromMinor) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'fromMinor'],
          ...issueOf(dcaMessages.ruleFrom),
        });
      }
    });
  });

/** Which charitable activity each programme's grants are reported under, by programme id. */
export const programmeActivitiesSchema = z
  .array(z.strictObject({ programmeId: idSchema, activityKey: keyOf(dcaMessages.programmes) }))
  .max(500, says(dcaMessages.programmes))
  .refine(
    (rows) => new Set(rows.map((row) => row.programmeId)).size === rows.length,
    says(dcaMessages.programmes),
  );

export const dcaSettingsInputSchema = z
  .strictObject({
    words: wordsSchema,
    buyingRules: buyingRulesSchema,
    programmeActivities: programmeActivitiesSchema,
    /** Days ahead that a milestone, a payment or the end of a contract counts as coming up. */
    warnDays: whole(1, 365, dcaMessages.warnDays),
  })
  .superRefine(({ words, programmeActivities }, ctx) => {
    const known = new Set(words.activities.map((activity) => activity.key));
    programmeActivities.forEach((row, index) => {
      if (!known.has(row.activityKey)) {
        ctx.addIssue({
          code: 'custom',
          path: ['programmeActivities', index, 'activityKey'],
          ...issueOf(dcaMessages.programmes),
        });
      }
    });
  });

export type DcaSettingsInput = z.infer<typeof dcaSettingsInputSchema>;

export const dcaSettingsSchema = z.object({
  words: wordsSchema,
  buyingRules: z.array(buyingRuleSchema),
  programmeActivities: programmeActivitiesSchema,
  warnDays: z.int(),
});

export type DcaSettings = z.infer<typeof dcaSettingsSchema>;

/** As they are read, with when they were last saved: null until the organisation saves some. */
export const savedDcaSettingsSchema = dcaSettingsSchema.extend({
  updatedAt: timestampSchema.nullable(),
});

export type SavedDcaSettings = z.infer<typeof savedDcaSettingsSchema>;

const words = (entries: Readonly<Record<string, string>>): Word[] =>
  Object.entries(entries).map(([key, label]) => ({ key, label, archived: false }));

const stage = (key: string, label: string, phase: Phase): Stage => ({
  key,
  label,
  phase,
  archived: false,
});

const category = (key: string, label: string, support = false): Category => ({
  key,
  label,
  support,
  archived: false,
});

export const shippedDcaSettings: DcaSettings = {
  words: {
    kinds: words({
      delivery: 'Service or programme',
      research: 'Research',
      event: 'Event or convening',
      campaign: 'Campaign',
      capital: 'Building or equipment',
    }),
    stages: [
      stage('idea', 'Idea', 'before'),
      stage('planned', 'Planned', 'before'),
      stage('running', 'Running', 'during'),
      stage('finishing', 'Finishing', 'during'),
      stage('evaluating', 'Evaluating', 'after'),
    ],
    teamRoles: words({
      delivery: 'Delivery',
      oversight: 'Oversight',
      advice: 'Advice',
      administration: 'Administration',
    }),
    partnerRoles: words({
      delivery: 'Delivers part of it',
      adviser: 'Advises',
      funder: 'Pays for part of it',
      host: 'Hosts',
      participant: 'Takes part',
    }),
    costCategories: [
      category('staff', 'Staff time'),
      category('services', 'Services and consultants'),
      category('events', 'Events and venues'),
      category('travel', 'Travel'),
      category('materials', 'Materials and equipment'),
      category('communications', 'Communications'),
      category('management', 'Management and administration', true),
      category('governance', 'Governance', true),
    ],
    activities: [
      {
        key: 'charitable_work',
        label: 'Charitable work',
        description: 'Replace this with the activities your annual report describes.',
        archived: false,
      },
    ],
    supportKinds: words({
      advice: 'Advice',
      training: 'Training',
      introductions: 'Introductions',
      visit: 'Visit',
      review: 'Comments on a plan or draft',
    }),
  },
  buyingRules: [
    { fromMinor: 0, quotes: 1, approval: false, note: 'Choose a supplier who is good value.' },
    { fromMinor: 1_000_00, quotes: 2, approval: true, note: '' },
    { fromMinor: 5_000_00, quotes: 3, approval: true, note: '' },
    {
      fromMinor: 50_000_00,
      quotes: 3,
      approval: true,
      note: 'Invite tenders in writing, and keep how each one was scored with the purchase.',
    },
  ],
  programmeActivities: [],
  warnDays: DEFAULT_WARN_DAYS,
};

/** The rule for something worth `amountMinor` in the organisation's own currency. */
export function ruleFor(rules: readonly BuyingRule[], amountMinor: number): BuyingRule {
  const found = rules.findLast((rule) => amountMinor >= rule.fromMinor) ?? rules[0];
  return found ?? { fromMinor: 0, quotes: 0, approval: false, note: '' };
}
