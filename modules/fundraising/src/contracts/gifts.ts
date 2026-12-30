// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money that came in. A gift names a supporter on the shared record, or
// nobody where nobody can be named, such as a collection tin. One recorded
// in error or paid back is taken out and stays on the record. Whether Gift
// Aid can be claimed is worked out from the gift and the donor's
// declarations each time it is read (gift-aid.ts).

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { aidStandingSchema, aidStandings, giftAidBars } from './gift-aid.ts';
import { fundraisingMessages, says } from './messages.ts';
import { giftPaymentSchema } from './platforms.ts';
import {
  allSchema,
  amount,
  choice,
  dateSchema,
  day,
  keyOf,
  optionalLine,
  pageSchema,
  paragraphs,
  REFERENCE_PATTERN,
  searchSchema,
  shaped,
  timestampSchema,
} from './schemas.ts';

export const GIFTS_PAGE_SIZE = 25;

export const keyedSchema = z.object({ key: z.string(), label: z.string() });

export type Keyed = z.infer<typeof keyedSchema>;

export const staffSchema = z.object({ membershipId: idSchema, name: z.string().nullable() });

export type Staff = z.infer<typeof staffSchema>;

export const supporterKinds = ['person', 'organisation'] as const;

export const supporterNameSchema = z.object({
  id: idSchema,
  name: z.string(),
  kind: z.enum(supporterKinds),
});

export type SupporterName = z.infer<typeof supporterNameSchema>;

/** A record named by its id, such as a campaign or a fund. */
export const namedSchema = z.object({ id: idSchema, name: z.string() });

export type Named = z.infer<typeof namedSchema>;

/** An amount and its currency. */
export const sumSchema = z.object({ currency: currencySchema, amountMinor: z.int() });

export type Sum = z.infer<typeof sumSchema>;

export const giftInputSchema = z
  .strictObject({
    donorId: idSchema.nullable(),
    receivedOn: day(fundraisingMessages.receivedOn),
    amountMinor: amount(fundraisingMessages.amount),
    currency: currencySchema,
    methodKey: keyOf(fundraisingMessages.method),
    reference: shaped(REFERENCE_PATTERN, fundraisingMessages.reference).nullable(),
    campaignId: idSchema.nullable(),
    fundId: idSchema.nullable(),
    /** What the donor said it is for, where they did. */
    restriction: optionalLine(500),
    promiseId: idSchema.nullable(),
    legacyId: idSchema.nullable(),
    askId: idSchema.nullable(),
    /** What the donor got back for it. */
    benefitMinor: amount(fundraisingMessages.benefit, 0),
    /** Why Gift Aid can never be claimed on it, where someone has said so. */
    giftAidBar: choice(giftAidBars, fundraisingMessages.giftAidBar).nullable(),
    thanksWanted: z.boolean(),
    note: paragraphs(2000),
    /** Record it although one just like it is there already. */
    another: z.boolean().optional(),
  })
  .refine(
    ({ promiseId, legacyId, askId }) =>
      [promiseId, legacyId, askId].filter((id) => id !== null).length <= 1,
    { ...says(fundraisingMessages.oneSource), path: ['askId'] },
  )
  .refine(({ benefitMinor, amountMinor }) => benefitMinor <= amountMinor, {
    ...says(fundraisingMessages.benefit),
    path: ['benefitMinor'],
  });

export type GiftInput = z.infer<typeof giftInputSchema>;

export const voidReasons = ['mistake', 'refunded', 'bounced', 'disputed'] as const;

export type VoidReason = (typeof voidReasons)[number];

export const voidReasonLabels: Readonly<Record<VoidReason, string>> = {
  mistake: 'Recorded by mistake',
  refunded: 'Paid back to the donor',
  bounced: 'The payment did not go through',
  disputed: 'The donor’s bank took it back',
};

export const voidGiftSchema = z.strictObject({
  reason: choice(voidReasons, fundraisingMessages.voidReason),
  /** The day the money went back; today where nobody says. A mistake was never money, so it has none. */
  givenBackOn: day(fundraisingMessages.givenBackOn).optional(),
});

export type VoidGift = z.infer<typeof voidGiftSchema>;

/** A gift as a list shows it. */
export const giftRowSchema = z.object({
  id: idSchema,
  donor: supporterNameSchema.nullable(),
  /** The legacy it came from. */
  estate: namedSchema.nullable(),
  receivedOn: dateSchema,
  amountMinor: z.int(),
  currency: currencySchema,
  method: keyedSchema,
  reference: z.string().nullable(),
  campaign: namedSchema.nullable(),
  fund: namedSchema.nullable(),
  aid: aidStandingSchema,
  /** Null where nobody asked to be thanked, or nobody can be. */
  thanked: z.boolean().nullable(),
  voidReason: z.enum(voidReasons).nullable(),
});

export type GiftRow = z.infer<typeof giftRowSchema>;

/** What a gift came from: a promise, a legacy or an ask. */
export const giftSourceSchema = z.object({
  kind: z.enum(['promise', 'legacy', 'ask']),
  id: idSchema,
  name: z.string(),
});

export type GiftSource = z.infer<typeof giftSourceSchema>;

export const giftLetterSchema = z.object({
  id: idSchema,
  way: z.string(),
  status: z.string(),
  /** Whether it is the gift's receipt, and not a thank-you alone. */
  receipt: z.boolean(),
  sentOn: dateSchema,
});

export const giftSchema = giftRowSchema.extend({
  restriction: z.string(),
  source: giftSourceSchema.nullable(),
  benefitMinor: z.int(),
  giftAidBar: z.enum(giftAidBars).nullable(),
  /** What HMRC adds to it, where it can be claimed or has been. */
  taxMinor: z.int().nullable(),
  /** The last day Gift Aid can be claimed on it. */
  claimBy: dateSchema.nullable(),
  declarationId: idSchema.nullable(),
  claim: z.object({ id: idSchema, number: z.int(), status: z.string() }).nullable(),
  /** The claims it is on as a small donation, each with how much of it. */
  smallClaims: z.array(z.object({ id: idSchema, number: z.int(), amountMinor: z.int() })),
  /** The claim that gives back the tax on it, once it was taken out. */
  givenBack: z.object({ id: idSchema, number: z.int() }).nullable(),
  thanksWanted: z.boolean(),
  letters: z.array(giftLetterSchema),
  note: z.string(),
  importName: z.string().nullable(),
  recordedBy: staffSchema,
  recordedAt: timestampSchema,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  voidedBy: staffSchema.nullable(),
  voidedAt: timestampSchema.nullable(),
  /** The day the money went back, as a payment service or a person said. */
  givenBackOn: dateSchema.nullable(),
  /** The payment it was, where it came through a service or a giving site. */
  payment: giftPaymentSchema.nullable(),
  /** The payout or paying-in that took it to the bank. */
  deposit: z.object({ id: idSchema, on: dateSchema, coming: z.boolean() }).nullable(),
  /** The gift it stands in place of, and the one that stands in its own, after part went back. */
  replaces: idSchema.nullable(),
  replacedBy: idSchema.nullable(),
  /** Its amount, day and benefit are fixed, because it is on a claim. */
  fixed: z.boolean(),
});

export type Gift = z.infer<typeof giftSchema>;

export const giftShows = [
  'all',
  'unthanked',
  'unnamed',
  'unfunded',
  'restricted',
  'voided',
] as const;

export type GiftShow = (typeof giftShows)[number];

export const giftShowLabels: Readonly<Record<GiftShow, string>> = {
  all: 'Every gift',
  unthanked: 'Not thanked yet',
  unnamed: 'Imported with no donor',
  unfunded: 'No fund chosen',
  restricted: 'For a purpose the donor chose',
  voided: 'Taken out',
};

export const giftQuerySchema = z.strictObject({
  q: searchSchema,
  show: z.enum(giftShows).default('all'),
  aid: z.enum(['', ...aidStandings]).default(''),
  method: z.string().max(40).default(''),
  donor: idSchema.optional(),
  campaign: idSchema.optional(),
  fund: idSchema.optional(),
  promise: idSchema.optional(),
  legacy: idSchema.optional(),
  ask: idSchema.optional(),
  /** A payment, for the gifts recorded by hand that could be the same money. */
  payment: idSchema.optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  page: pageSchema,
  all: allSchema,
});

export type GiftQuery = z.input<typeof giftQuerySchema>;

/** The same with every default filled in. */
export type GiftFilter = z.output<typeof giftQuerySchema>;

/** Latest first. The totals count every gift the filter found. */
export const giftListSchema = z.object({
  gifts: z.array(giftRowSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
  totals: z.array(sumSchema),
});

export type GiftList = z.infer<typeof giftListSchema>;

/** What the forms offer: the campaigns, funds, currencies and staff in use. */
export const fundraisingChoicesSchema = z.object({
  /** Open ones, an appeal straight after its campaign. */
  campaigns: z.array(
    namedSchema.extend({
      parentId: idSchema.nullable(),
      currency: currencySchema,
      fundId: idSchema.nullable(),
    }),
  ),
  /** Empty where Fund Accounting is off. */
  funds: z.array(namedSchema),
  staff: z.array(staffSchema),
  currencies: z.array(currencySchema),
  base: currencySchema,
  today: dateSchema,
  /** Whether the caller may add someone new to the shared record. */
  mayAddPeople: z.boolean(),
  /** The organisation's consent purposes, for its settings to choose from. */
  purposes: z.array(keyedSchema),
});

export type FundraisingChoices = z.infer<typeof fundraisingChoicesSchema>;
