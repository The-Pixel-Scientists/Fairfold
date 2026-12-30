// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's own words for its fundraising, its thank-you letters
// and its Gift Aid details. An entry is archived, never removed, so a
// record never loses its word. What the service itself reads is kept
// beside the word: whether a stage is still open, and how likely an ask at
// that stage usually is.

import { z } from 'zod';

import { fundraisingMessages, says } from './messages.ts';
import {
  issueOf,
  keyOf,
  KEY_PATTERN,
  line,
  paragraphs,
  timestampSchema,
  whole,
} from './schemas.ts';

export const MAX_WORDS = 40;
export const MAX_LETTERS = 20;

export const wordLists = [
  'campaignKinds',
  'askKinds',
  'askStages',
  'legacyStages',
  'methods',
] as const;

export type WordList = (typeof wordLists)[number];

export const wordListLabels: Readonly<Record<WordList, string>> = {
  campaignKinds: 'Kinds of campaign',
  askKinds: 'Kinds of ask',
  askStages: 'Stages of an ask',
  legacyStages: 'Stages of a legacy',
  methods: 'Ways to give',
};

/** What reaching a stage of an ask means. */
export const askOutcomes = ['open', 'won', 'lost'] as const;

export type AskOutcome = (typeof askOutcomes)[number];

export const askOutcomeLabels: Readonly<Record<AskOutcome, string>> = {
  open: 'Still open',
  won: 'They said yes',
  lost: 'It will not happen',
};

/** What reaching a stage of a legacy means. */
export const legacyOutcomes = ['open', 'paid', 'lost'] as const;

export type LegacyOutcome = (typeof legacyOutcomes)[number];

export const legacyOutcomeLabels: Readonly<Record<LegacyOutcome, string>> = {
  open: 'Still open',
  paid: 'Paid in full',
  lost: 'Nothing to come',
};

/**
 * How money given one way reaches the bank: each gift by itself, several as
 * one amount, or not at all.
 */
export const arrivals = ['alone', 'together', 'never'] as const;

export type Arrival = (typeof arrivals)[number];

export const arrivalLabels: Readonly<Record<Arrival, string>> = {
  alone: 'Each gift by itself',
  together: 'Several gifts as one amount',
  never: 'It is not money',
};

const word = {
  key: keyOf(fundraisingMessages.wordKey),
  label: line(80, fundraisingMessages.wordLabel),
  archived: z.boolean(),
};

export const wordSchema = z.strictObject(word);

export const askStageSchema = z.strictObject({
  ...word,
  outcome: z.enum(askOutcomes),
  /** How likely an ask at this stage usually is, out of 100. Each ask can say otherwise. */
  likelihood: whole(0, 100, fundraisingMessages.likelihood),
});

export const legacyStageSchema = z.strictObject({ ...word, outcome: z.enum(legacyOutcomes) });

/** A way to give. One saved before Fairfold asked says nothing, and arrivalOf() answers for it. */
export const methodSchema = z.strictObject({ ...word, arrives: z.enum(arrivals).optional() });

export type Word = z.infer<typeof wordSchema>;
export type GiftMethod = z.infer<typeof methodSchema>;
export type AskStage = z.infer<typeof askStageSchema>;
export type LegacyStage = z.infer<typeof legacyStageSchema>;

const list = <T extends z.ZodType<Word>>(entry: T) =>
  z
    .array(entry)
    .max(MAX_WORDS, says(fundraisingMessages.wordLimit))
    .superRefine((words, ctx) => {
      if (words.every((entry) => entry.archived)) {
        ctx.addIssue({ code: 'custom', ...issueOf(fundraisingMessages.wordOpen) });
      }
      for (const read of ['key', 'label'] as const) {
        const seen = new Set<string>();
        words.forEach((entry, index) => {
          const value = entry[read].toLowerCase();
          if (seen.has(value)) {
            ctx.addIssue({
              code: 'custom',
              path: [index, read],
              ...issueOf(fundraisingMessages.wordOnce),
            });
          }
          seen.add(value);
        });
      }
    });

/** Stages in order. One that is open and in use is always there to start from. */
const stages = <T extends z.ZodType<Word & { outcome: string }>>(entry: T) =>
  list(entry).refine(
    (all) => all.some(({ outcome, archived }) => outcome === 'open' && !archived),
    says(fundraisingMessages.stageOpen),
  );

export const wordsSchema = z.strictObject({
  campaignKinds: list(wordSchema),
  askKinds: list(wordSchema),
  askStages: stages(askStageSchema),
  legacyStages: stages(legacyStageSchema),
  methods: list(methodSchema),
});

export type Words = z.infer<typeof wordsSchema>;

/** What a thank-you's wording may name, each filled in when it is written. */
export const letterPlaceholders = {
  donor: 'the donor’s name',
  greeting: 'who the letter is to',
  amount: 'what they gave in all',
  gifts: 'each gift and its day',
  campaign: 'the campaign, where the gifts have one',
  organisation: 'your organisation',
} as const;

export type LetterPlaceholder = keyof typeof letterPlaceholders;

/** The wording with each `{{placeholder}}` filled in. One it does not know is left as it is. */
export function fillLetter(
  text: string,
  values: Readonly<Record<LetterPlaceholder, string>>,
): string {
  return text.replaceAll(/\{\{\s*([a-z]+)\s*\}\}/g, (whole: string, name: string) =>
    Object.hasOwn(values, name) ? values[name as LetterPlaceholder] : whole,
  );
}

const letterText = paragraphs(8000).refine(
  (value) => value !== '',
  says(fundraisingMessages.letterBody),
);

export const letterTemplateSchema = z.strictObject({
  key: keyOf(fundraisingMessages.wordKey),
  name: line(80, fundraisingMessages.letterName),
  subject: line(200, fundraisingMessages.letterSubject),
  body: letterText,
});

export type LetterTemplate = z.infer<typeof letterTemplateSchema>;

/** What a declaration's wording names: the charity, as HMRC knows it. */
export const giftAidWording = (wording: string, charity: string): string =>
  wording.replaceAll(/\{\{\s*charity\s*\}\}/g, charity);

const wording = paragraphs(4000).refine(
  (value) => value !== '',
  says(fundraisingMessages.declarationWording),
);

export const giftAidSettingsSchema = z.strictObject({
  /** Empty until the organisation says. Nothing is claimed while it is. */
  charityName: z.string().trim().max(200),
  /** For one gift. */
  wordingOne: wording,
  /** For every gift from a day on. */
  wordingAll: wording,
});

export type GiftAidSettings = z.infer<typeof giftAidSettingsSchema>;

/** What every receipt says, so what its letter has to name. */
export const receiptNeeds = ['gifts', 'organisation'] as const satisfies LetterPlaceholder[];

/** Whether a letter can be a receipt: it names each gift with its day, and the organisation. */
export const isReceipt = ({ body }: Pick<LetterTemplate, 'body'>): boolean => {
  const named = new Set([...body.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(([, name]) => name));
  return receiptNeeds.every((name) => named.has(name));
};

/** The email a donor gets when a payment is recorded as their gift. */
export const receiptSettingsSchema = z.strictObject({
  /** One of the letters, or null for the wording Fairfold ships. */
  templateKey: keyOf(fundraisingMessages.receiptLetter).nullable(),
  /** Whether it is the thank-you as well, so that nobody has to write another. */
  thanks: z.boolean(),
});

export type ReceiptSettings = z.infer<typeof receiptSettingsSchema>;

const methodKeys = z
  .array(keyOf(fundraisingMessages.smallMethods))
  .max(MAX_WORDS, says(fundraisingMessages.smallMethods))
  .refine((keys) => new Set(keys).size === keys.length, says(fundraisingMessages.smallMethods));

/** Claiming on small donations in cash or by contactless card, which need no declaration. */
export const smallDonationSettingsSchema = z
  .strictObject({
    on: z.boolean(),
    /** The ways of giving that count. */
    methods: methodKeys,
    /** Those of them where one amount is many people's coins, such as a tin. */
    collections: methodKeys,
  })
  .refine(({ methods, collections }) => collections.every((key) => methods.includes(key)), {
    path: ['collections'],
    ...says(fundraisingMessages.smallMethods),
  });

export type SmallDonationSettings = z.infer<typeof smallDonationSettingsSchema>;

const settings = {
  words: wordsSchema,
  letters: z
    .array(letterTemplateSchema)
    .min(1, says(fundraisingMessages.letterLimit))
    .max(MAX_LETTERS, says(fundraisingMessages.letterLimit)),
  giftAid: giftAidSettingsSchema,
  /** The shared consent purposes (ADR 0033) that cover asking for money. */
  contactPurposes: z
    .array(z.string().refine((key) => KEY_PATTERN.test(key), says(fundraisingMessages.purposes)))
    .max(30, says(fundraisingMessages.purposes))
    .refine((keys) => new Set(keys).size === keys.length, says(fundraisingMessages.purposes)),
  /** Days after a gift that a thank-you is late. */
  thankDays: whole(1, 365, fundraisingMessages.days),
  /** Days ahead that a decision, a payment or a deadline counts as coming up. */
  warnDays: whole(1, 365, fundraisingMessages.days),
  /** Days after it was due that a promised payment counts as missed. */
  lateDays: whole(0, 90, fundraisingMessages.lateDays),
  /** Months without a gift before a supporter counts as lapsed. */
  lapseMonths: whole(1, 120, fundraisingMessages.lapseMonths),
};

/** Left out, receipts and small donations stay as they are saved. */
export const fundraisingSettingsInputSchema = z
  .strictObject({
    ...settings,
    receipts: receiptSettingsSchema.optional(),
    smallDonations: smallDonationSettingsSchema.optional(),
  })
  .superRefine(({ letters }, ctx) => {
    for (const read of ['key', 'name'] as const) {
      const seen = new Set<string>();
      letters.forEach((letter, index) => {
        const value = letter[read].toLowerCase();
        if (seen.has(value)) {
          ctx.addIssue({
            code: 'custom',
            path: ['letters', index, read],
            ...issueOf(fundraisingMessages.wordOnce),
          });
        }
        seen.add(value);
      });
    }
  });

export type FundraisingSettingsInput = z.infer<typeof fundraisingSettingsInputSchema>;

export const fundraisingSettingsSchema = z.object({
  ...settings,
  receipts: receiptSettingsSchema,
  smallDonations: smallDonationSettingsSchema,
});

export type FundraisingSettings = z.infer<typeof fundraisingSettingsSchema>;

/** As they are read, with when they were last saved: null until the organisation saves some. */
export const savedFundraisingSettingsSchema = fundraisingSettingsSchema.extend({
  updatedAt: timestampSchema.nullable(),
});

export type SavedFundraisingSettings = z.infer<typeof savedFundraisingSettingsSchema>;

const words = (entries: Readonly<Record<string, string>>): Word[] =>
  Object.entries(entries).map(([key, label]) => ({ key, label, archived: false }));

const askStage = (
  key: string,
  label: string,
  likelihood: number,
  outcome: AskOutcome = 'open',
): AskStage => ({ key, label, outcome, likelihood, archived: false });

const legacyStage = (key: string, label: string, outcome: LegacyOutcome = 'open'): LegacyStage => ({
  key,
  label,
  outcome,
  archived: false,
});

const SHIPPED_ARRIVALS: Readonly<Partial<Record<string, Arrival>>> = {
  cheque: 'together',
  cash: 'together',
  card: 'together',
  direct_debit: 'together',
  platform: 'together',
  charity_account: 'together',
  payroll: 'together',
  shares: 'never',
};

/** How money given this way reaches the bank, as the organisation says or as it usually does. */
export const arrivalOf = ({ key, arrives }: Pick<GiftMethod, 'key' | 'arrives'>): Arrival =>
  arrives ?? SHIPPED_ARRIVALS[key] ?? 'alone';

/** The receipt an organisation has until it chooses a letter of its own. */
export const shippedReceipt: LetterTemplate = {
  key: 'receipt',
  name: 'Receipt',
  subject: 'Your gift to {{organisation}}',
  body: 'Dear {{greeting}},\n\nThis is a receipt for your gift to {{organisation}}.\n\n{{gifts}}\n\nPlease keep it for your records.\n\n{{organisation}}',
};

export const shippedFundraisingSettings: FundraisingSettings = {
  words: {
    campaignKinds: words({
      appeal: 'Appeal',
      event: 'Event',
      challenge: 'Challenge or sponsored event',
      membership_drive: 'Regular giving drive',
      capital: 'Capital campaign',
      emergency: 'Emergency appeal',
    }),
    askKinds: words({
      trust: 'Trust or foundation',
      company: 'Company',
      major_donor: 'Major donor',
      statutory: 'Public body',
      partnership: 'Partnership',
    }),
    askStages: [
      askStage('research', 'Finding out', 10),
      askStage('contact', 'In touch', 20),
      askStage('preparing', 'Preparing the ask', 30),
      askStage('asked', 'Asked', 40),
      askStage('talking', 'Talking it through', 60),
      askStage('won', 'Said yes', 100, 'won'),
      askStage('lost', 'Said no', 0, 'lost'),
      askStage('dropped', 'Not going ahead', 0, 'lost'),
    ],
    legacyStages: [
      legacyStage('told', 'Told about it'),
      legacyStage('confirmed', 'Will seen'),
      legacyStage('administering', 'Estate being settled'),
      legacyStage('part_paid', 'Part paid'),
      legacyStage('paid', 'Paid in full', 'paid'),
      legacyStage('nothing', 'Nothing to come', 'lost'),
    ],
    methods: words({
      transfer: 'Bank transfer',
      standing_order: 'Standing order',
      direct_debit: 'Direct Debit',
      card: 'Card',
      cheque: 'Cheque',
      cash: 'Cash',
      platform: 'Online giving page',
      charity_account: 'Charity account or voucher',
      payroll: 'Payroll giving',
      shares: 'Shares',
    }),
  },
  letters: [
    {
      key: 'thank_you',
      name: 'Thank you',
      subject: 'Thank you for your gift',
      body: 'Dear {{greeting}},\n\nThank you for giving {{amount}} to {{organisation}}.\n\n{{gifts}}\n\nYour support makes our work possible, and we are grateful for it.\n\nYours sincerely,\n\n{{organisation}}',
    },
    {
      key: 'regular_gift',
      name: 'Regular giver, once a year',
      subject: 'Thank you for giving through the year',
      body: 'Dear {{greeting}},\n\nThank you for giving regularly to {{organisation}}. Since we last wrote you have given {{amount}}.\n\n{{gifts}}\n\nKnowing that this comes in lets us plan ahead, and we are grateful for it.\n\nYours sincerely,\n\n{{organisation}}',
    },
    {
      key: 'in_memory',
      name: 'In memory, or a legacy',
      subject: 'Thank you',
      body: 'Dear {{greeting}},\n\nWe have received {{amount}}, and we are very grateful for it. Please accept our sympathy, and our thanks for thinking of {{organisation}} at this time.\n\nYours sincerely,\n\n{{organisation}}',
    },
  ],
  giftAid: {
    charityName: '',
    wordingOne:
      'I want to Gift Aid this donation to {{charity}}.\n\nI am a UK taxpayer and understand that if I pay less Income Tax and/or Capital Gains Tax in the current tax year than the amount of Gift Aid claimed on all my donations it is my responsibility to pay any difference.',
    wordingAll:
      'I want to Gift Aid this donation and any donations I make in the future or have made in the past 4 years to {{charity}}.\n\nI am a UK taxpayer and understand that if I pay less Income Tax and/or Capital Gains Tax than the amount of Gift Aid claimed on all my donations in that tax year it is my responsibility to pay any difference.',
  },
  contactPurposes: [],
  thankDays: 14,
  warnDays: 30,
  lateDays: 7,
  lapseMonths: 18,
  receipts: { templateKey: null, thanks: false },
  smallDonations: { on: false, methods: ['cash'], collections: [] },
};
