// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money that comes in through a payment service (ADR 0103). The charity
// connects its own account with a key that can only read. Fairfold reads
// what was paid, says whose it probably is and waits for somebody to agree.
// It never takes a payment, and it never sees a card or a bank account.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { giftRowSchema, keyedSchema, namedSchema, supporterNameSchema } from './gifts.ts';
import { matchKinds, newDonorSchema } from './imports.ts';
import { fundraisingMessages, says } from './messages.ts';
import { paymentPlatforms, paymentServices, type PaymentService } from './platforms.ts';
import {
  allSchema,
  amount,
  dateSchema,
  day,
  issueOf,
  keyOf,
  line,
  optionalLine,
  pageSchema,
  searchSchema,
  timestampSchema,
} from './schemas.ts';

export interface PaymentServiceKey {
  /** What the service calls the part of the key that is no secret, where there is one. */
  readonly accountName: string | null;
  readonly secret: string;
  readonly help: string;
  readonly pattern: RegExp;
  /** The key itself says whether it is for practice. PayPal's does not. */
  readonly practice: RegExp | null;
  /** How its payments are usually given, as Fairfold ships the words. */
  readonly methodKey: string;
  /** How far back the service looks, in days; null where it has no limit. */
  readonly daysBack: number | null;
}

/** The key each service gives out, and how to tell a wrong one before it is kept. */
export const paymentServiceKeys: Readonly<Record<PaymentService, PaymentServiceKey>> = {
  stripe: {
    accountName: null,
    secret: 'Restricted key',
    help: 'In Stripe, open Developers, then API keys, and create a restricted key. Give it Read access to Balance, Charges, Customers, Disputes, Payment refunds and Payouts, and nothing else. It starts with rk_.',
    pattern: /^rk_(?:live|test)_[A-Za-z0-9]{10,240}$/,
    practice: /^rk_test_/,
    methodKey: 'card',
    daysBack: null,
  },
  paypal: {
    accountName: 'Client ID',
    secret: 'Secret',
    help: 'In the PayPal developer dashboard, open Apps & Credentials and create an app for your business account. Switch on Transaction search for it, and leave its other features off. Fairfold only ever reads, but it cannot tell whether an app may do more.',
    pattern: /^[A-Za-z0-9_-]{20,200}$/,
    practice: null,
    methodKey: 'card',
    // Three years, less a little for the time it takes to get going.
    daysBack: 1_090,
  },
  gocardless: {
    accountName: null,
    secret: 'Access token',
    help: 'In GoCardless, open Developers, then Create, then Access token, and choose read-only access. Fairfold cannot tell one that can write, so check before you copy it. It starts with live_.',
    pattern: /^(?:live|sandbox)_[A-Za-z0-9_-]{10,240}$/,
    practice: /^sandbox_/,
    methodKey: 'direct_debit',
    daysBack: null,
  },
};

/** Whether a key is for practice. Where it does not say so itself, the member did. */
export const isPracticeKey = (
  kind: PaymentService,
  { secret, practice }: { readonly secret: string; readonly practice: boolean },
): boolean => paymentServiceKeys[kind].practice?.test(secret.trim()) ?? practice;

/** What can stop a connection. */
export const paymentProblems = [
  'key_refused',
  'not_allowed',
  'no_secret',
  'unreachable',
  'unreadable',
] as const;

export type PaymentProblem = (typeof paymentProblems)[number];

export const paymentProblemLabels: Readonly<Record<PaymentProblem, string>> = {
  key_refused: 'The service did not accept the key. Make a new one and enter it here.',
  not_allowed:
    'The key works, but it may not read payments or payouts. Give it the access listed and read it again, or make a new key.',
  no_secret:
    'This server can no longer open the key it was given. Enter the key again, or ask whoever runs the server.',
  unreachable: 'The service did not answer for several hours. Try again.',
  unreadable: 'The service answered in a way that Fairfold could not read. Try again later.',
};

export const paymentSourceStatuses = ['new', 'working', 'stopped', 'ended'] as const;

export type PaymentSourceStatus = (typeof paymentSourceStatuses)[number];

export const paymentSourceStatusLabels: Readonly<Record<PaymentSourceStatus, string>> = {
  new: 'Not read yet',
  working: 'Working',
  stopped: 'Stopped',
  ended: 'Disconnected',
};

const sourceSettings = {
  name: line(100, fundraisingMessages.sourceName),
  methodKey: keyOf(fundraisingMessages.method),
  campaignId: idSchema.nullable(),
  fundId: idSchema.nullable(),
  /** Whether a payment from a donor who is known for certain is recorded without anyone looking. */
  recordsKnown: z.boolean(),
  /** Whether a donor is emailed a receipt when a payment from it is recorded as their gift. */
  receipts: z.boolean(),
};

const sourceKey = {
  accountName: z.string().trim().max(200).nullable(),
  secret: z.string().trim().min(1, says(fundraisingMessages.sourceSecret)).max(500),
  practice: z.boolean(),
};

const keyProblems = (
  kind: PaymentService,
  { accountName, secret }: { readonly accountName: string | null; readonly secret: string },
): ('accountName' | 'secret')[] => [
  ...((paymentServiceKeys[kind].accountName === null) === (accountName === null) &&
  (accountName === null || /^[A-Za-z0-9._@:-]{10,200}$/.test(accountName))
    ? []
    : ['accountName' as const]),
  // An empty one has been told of already.
  ...(secret === '' || paymentServiceKeys[kind].pattern.test(secret) ? [] : ['secret' as const]),
];

/** What is wrong with a key for this service, by field. */
export const checkSourceKey = (
  kind: PaymentService,
  key: { readonly accountName: string | null; readonly secret: string },
) =>
  keyProblems(kind, key).map((path) => ({
    path,
    message:
      path === 'secret' ? fundraisingMessages.sourceSecret : fundraisingMessages.sourceAccountName,
  }));

export const paymentSourceInputSchema = z
  .strictObject({
    kind: z.enum(paymentServices),
    ...sourceSettings,
    ...sourceKey,
    startOn: day(fundraisingMessages.sourceStartOn),
  })
  .superRefine((value, ctx) => {
    for (const { path, message } of checkSourceKey(value.kind, value)) {
      ctx.addIssue({ code: 'custom', path: [path], ...issueOf(message) });
    }
  });

export type PaymentSourceInput = z.infer<typeof paymentSourceInputSchema>;

export const paymentSourceChangeSchema = z.strictObject(sourceSettings);

export type PaymentSourceChange = z.infer<typeof paymentSourceChangeSchema>;

/** Another key for the same account. */
export const paymentSourceKeySchema = z.strictObject(sourceKey);

export type PaymentSourceKey = z.infer<typeof paymentSourceKeySchema>;

export const paymentSourceSchema = z.object({
  id: idSchema,
  kind: z.enum(paymentServices),
  name: z.string(),
  accountName: z.string().nullable(),
  practice: z.boolean(),
  /** An example on a demo, with no account behind it to read. */
  madeUp: z.boolean(),
  status: z.enum(paymentSourceStatuses),
  problem: z.enum(paymentProblems).nullable(),
  startOn: dateSchema,
  method: keyedSchema,
  campaign: namedSchema.nullable(),
  fund: namedSchema.nullable(),
  recordsKnown: z.boolean(),
  receipts: z.boolean(),
  /** How far it has been read, and when it was last asked. */
  readTo: timestampSchema.nullable(),
  checkedAt: timestampSchema.nullable(),
  /** Payments from it that somebody still has to look at. */
  waiting: z.int(),
  updatedAt: timestampSchema,
});

export type PaymentSource = z.infer<typeof paymentSourceSchema>;

export const paymentSourceListSchema = z.object({
  /** Those in use first, then the ones that were disconnected. */
  sources: z.array(paymentSourceSchema),
  /** Whether this server can keep a key at all. */
  canKeepKeys: z.boolean(),
});

export type PaymentSourceList = z.infer<typeof paymentSourceListSchema>;

/** What happened to the money. */
export const paymentKinds = [
  'payment',
  'refund',
  'dispute',
  'dispute_won',
  'failure',
  'fee',
  'gift_aid',
  'other',
] as const;

export type PaymentKind = (typeof paymentKinds)[number];

export const paymentKindLabels: Readonly<Record<PaymentKind, string>> = {
  payment: 'Payment',
  refund: 'Refund',
  dispute: 'Taken back by the bank',
  dispute_won: 'Money returned to you',
  failure: 'Payment failed',
  fee: 'Fee',
  gift_aid: 'Gift Aid the site claimed',
  other: 'Other',
};

/** Money that came in and may be a gift. */
export const incomingKinds: readonly PaymentKind[] = ['payment', 'dispute_won'];
/** Money that went back, which changes the gift it was. */
export const returnedKinds: readonly PaymentKind[] = ['refund', 'dispute', 'failure'];

export const paymentStatuses = ['waiting', 'recorded', 'left_out', 'none'] as const;

export type PaymentStatus = (typeof paymentStatuses)[number];

export const paymentStatusLabels: Readonly<Record<PaymentStatus, string>> = {
  waiting: 'To check',
  recorded: 'Recorded',
  left_out: 'Not a gift',
  none: 'Nothing to do',
};

/** How the donor of a payment was found: `payer` has paid this way before. */
export const paymentMatches = ['payer', ...matchKinds] as const;

export type PaymentMatch = (typeof paymentMatches)[number];

/** What saying yes to money that went back does. */
export const returnEffects = [
  'take_out',
  'reduce',
  'nothing',
  'payment_first',
  'on_draft',
  'differs',
  'unknown',
] as const;

export type ReturnEffect = (typeof returnEffects)[number];

const giftBriefSchema = z.object({
  id: idSchema,
  donor: supporterNameSchema.nullable(),
  receivedOn: dateSchema,
  amountMinor: z.int(),
  currency: currencySchema,
});

export type GiftBrief = z.infer<typeof giftBriefSchema>;

export const paymentRowSchema = z.object({
  id: idSchema,
  platform: z.enum(paymentPlatforms),
  source: namedSchema.nullable(),
  kind: z.enum(paymentKinds),
  status: z.enum(paymentStatuses),
  takenOn: dateSchema,
  /** Before the fee, and below zero for money that went out. */
  amountMinor: z.int(),
  feeMinor: z.int(),
  currency: currencySchema,
  /** Kept only until somebody has dealt with it. */
  payerName: z.string(),
  payerEmail: z.string(),
  detail: z.string(),
  reference: z.string(),
  gift: giftBriefSchema.nullable(),
  /** Null for one that did not arrive. */
  payout: z.object({ id: idSchema, on: dateSchema, coming: z.boolean() }).nullable(),
  /** Taken before the first day the service was read, so it may be recorded by hand already. */
  beforeStart: z.boolean(),
  /** Whose it probably is, while it waits. */
  match: z
    .object({
      donor: supporterNameSchema.nullable(),
      by: z.enum(paymentMatches),
      promiseId: idSchema.nullable(),
      /** A gift recorded by hand that looks like the same money. */
      same: giftBriefSchema.nullable(),
      campaign: namedSchema.nullable(),
      fund: namedSchema.nullable(),
    })
    .nullable(),
  /** What money that went back does to the gift it was, while it waits. */
  back: z
    .object({
      effect: z.enum(returnEffects),
      gift: giftBriefSchema.nullable(),
      /** What is left of the gift. */
      leftMinor: z.int(),
      /** Gift Aid was claimed on it, so the next claim gives that tax back. */
      claimed: z.boolean(),
    })
    .nullable(),
});

export type PaymentRow = z.infer<typeof paymentRowSchema>;

export const paymentShows = ['waiting', 'recorded', 'left_out', 'all'] as const;

export type PaymentShow = (typeof paymentShows)[number];

export const paymentShowLabels: Readonly<Record<PaymentShow, string>> = {
  waiting: 'To check',
  recorded: 'Recorded as gifts',
  left_out: 'Not gifts',
  all: 'Everything',
};

export const PAYMENTS_PAGE_SIZE = 50;

export const paymentQuerySchema = z.strictObject({
  q: searchSchema,
  show: z.enum(paymentShows).default('waiting'),
  source: idSchema.optional(),
  payout: idSchema.optional(),
  page: pageSchema,
});

export type PaymentQuery = z.input<typeof paymentQuerySchema>;
export type PaymentFilter = z.output<typeof paymentQuerySchema>;

export const paymentListSchema = z.object({
  payments: z.array(paymentRowSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
  /** Whether there is anything to read payments from yet. */
  connected: z.boolean(),
});

export type PaymentList = z.infer<typeof paymentListSchema>;

const MAX_AT_ONCE = 100;

const some = <T extends z.ZodType>(entry: T) =>
  z
    .array(entry)
    .min(1, says(fundraisingMessages.paymentsChosen))
    .max(MAX_AT_ONCE, says(fundraisingMessages.paymentsChosen));

const paymentIds = some(idSchema).refine(
  (ids) => new Set(ids).size === ids.length,
  says(fundraisingMessages.paymentsChosen),
);

/** Payments that are gifts, each with whose it is. */
export const recordPaymentsSchema = z.strictObject({
  payments: some(
    z.strictObject({
      paymentId: idSchema,
      /** Someone on the shared record, someone to add to it, or nobody named. */
      donorId: idSchema.nullable(),
      newDonor: newDonorSchema.nullable(),
      promiseId: idSchema.nullable(),
      campaignId: idSchema.nullable(),
      fundId: idSchema.nullable(),
    }),
  ).refine(
    (rows) => new Set(rows.map(({ paymentId }) => paymentId)).size === rows.length,
    says(fundraisingMessages.paymentsChosen),
  ),
});

export type RecordPayments = z.infer<typeof recordPaymentsSchema>;

export const somePaymentsSchema = z.strictObject({ paymentIds });

export type SomePayments = z.infer<typeof somePaymentsSchema>;

export const leavePaymentsOutSchema = z.strictObject({
  paymentIds,
  /** Whether to take out the gifts some were recorded as. Without it, one recorded since is refused. */
  takeOut: z.boolean().optional(),
});

export type LeavePaymentsOut = z.infer<typeof leavePaymentsOutSchema>;

/** A gift that was recorded by hand before the payment was read. */
export const matchPaymentSchema = z.strictObject({ giftId: idSchema });

export type MatchPayment = z.infer<typeof matchPaymentSchema>;

export const paymentsDoneSchema = z.object({ payments: z.int() });

export type PaymentsDone = z.infer<typeof paymentsDoneSchema>;

/** Money that reached the bank in one go. */
export const depositKinds = ['payout', 'paid_in'] as const;

export type DepositKind = (typeof depositKinds)[number];

export const depositStates = ['coming', 'open', 'matched', 'failed'] as const;

export type DepositState = (typeof depositStates)[number];

export const depositStateLabels: Readonly<Record<DepositState, string>> = {
  coming: 'On its way',
  open: 'Payments to check',
  matched: 'Matched',
  failed: 'Did not arrive',
};

export const depositRowSchema = z.object({
  id: idSchema,
  kind: z.enum(depositKinds),
  platform: z.enum(paymentPlatforms).nullable(),
  source: namedSchema.nullable(),
  arrivedOn: dateSchema,
  /** What the bank statement shows. Below zero, the service took money out. */
  amountMinor: z.int(),
  currency: currencySchema,
  reference: z.string(),
  state: z.enum(depositStates),
  gifts: z.int(),
  /** Payments in it that somebody still has to look at. */
  waiting: z.int(),
});

export type DepositRow = z.infer<typeof depositRowSchema>;

export const depositShows = ['all', ...depositStates] as const;

export type DepositShow = (typeof depositShows)[number];

export const depositQuerySchema = z.strictObject({
  show: z.enum(depositShows).default('all'),
  page: pageSchema,
});

export type DepositQuery = z.input<typeof depositQuerySchema>;
export type DepositFilter = z.output<typeof depositQuerySchema>;

export const depositListSchema = z.object({
  deposits: z.array(depositRowSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
});

export type DepositList = z.infer<typeof depositListSchema>;

/** One part of how a deposit adds up. The parts come to its amount. */
export const depositPartSchema = z.object({
  kind: z.enum([...paymentKinds, 'left_out', 'unlisted']),
  count: z.int(),
  amountMinor: z.int(),
});

export type DepositPart = z.infer<typeof depositPartSchema>;

export const depositPartLabels: Readonly<Record<DepositPart['kind'], string>> = {
  payment: 'Gifts and payments',
  refund: 'Refunds',
  dispute: 'Taken back by the bank',
  dispute_won: 'Money returned to you',
  failure: 'Payments that failed',
  fee: 'Fees',
  gift_aid: 'Gift Aid the site claimed',
  other: 'Other',
  left_out: 'Payments that are not gifts',
  unlisted: 'Not listed by the service',
};

export const depositSchema = depositRowSchema.extend({
  /** Whether the service has said what is in it yet. */
  listed: z.boolean(),
  parts: z.array(depositPartSchema),
  payments: z.array(paymentRowSchema),
  /** The gifts recorded by hand that were paid in together. */
  handed: z.array(giftRowSchema),
  /** Why a paying-in cannot be undone, or null where it can. */
  stays: z.string().nullable(),
});

export type Deposit = z.infer<typeof depositSchema>;

export const MAX_PAID_IN = 500;

/**
 * How far back gifts are listed to be paid in. A charity that has recorded
 * cash for years is not asked about money it banked long ago.
 */
export const PAY_IN_DAYS = 180;

/** Gifts recorded by hand that reached the bank as one amount. */
export const paidInInputSchema = z.strictObject({
  arrivedOn: day(fundraisingMessages.paidInOn),
  reference: optionalLine(100),
  /** What was taken off before the money arrived. */
  feeMinor: amount(fundraisingMessages.paidInFee, 0),
  giftIds: z
    .array(idSchema)
    .min(1, says(fundraisingMessages.paidInGifts))
    .max(MAX_PAID_IN, says(fundraisingMessages.paidInGifts))
    .refine((ids) => new Set(ids).size === ids.length, says(fundraisingMessages.paidInGifts)),
});

export type PaidInInput = z.infer<typeof paidInInputSchema>;

export const toPayInQuerySchema = z.strictObject({
  /** `yes` lists every gift, however long ago it came in. */
  all: allSchema,
});

export type ToPayInFilter = z.output<typeof toPayInQuerySchema>;

/** The gifts not yet in a deposit whose way of giving arrives with others. */
export const toPayInSchema = z.object({
  gifts: z.array(giftRowSchema),
  /** Those that came from a giving site's file, with what the site took and claimed on them. */
  fromSites: z.array(
    z.object({
      giftId: idSchema,
      platform: z.enum(paymentPlatforms),
      feeMinor: z.int(),
      giftAidMinor: z.int(),
    }),
  ),
  /** The first day looked at. It is further back where small donations can still be claimed. */
  since: dateSchema,
  /** An earlier day, for the ways of giving that small donations are claimed on. */
  smallSince: dateSchema.nullable(),
  /** Whether there are more than are listed. */
  more: z.boolean(),
  /** How many came in before that day, and are listed only when asked for. */
  older: z.int(),
});

export type ToPayIn = z.infer<typeof toPayInSchema>;
