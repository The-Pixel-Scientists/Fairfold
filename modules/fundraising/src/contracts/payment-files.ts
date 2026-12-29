// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Files from a giving site, or from PayPal for a charity that has not
// connected it (ADR 0103). The browser reads the file. Its rows then wait
// to be checked, as a payment service's do, and a payout the file names is
// matched to the bank in the same way.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema, formatDay } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { MAX_IMPORT_ROWS, readAmount } from './imports.ts';
import { fundraisingMessages, says } from './messages.ts';
import { filePlatforms, type FilePlatform } from './platforms.ts';
import { amount, day, keyOf, line, optionalLine, shaped, timestampSchema } from './schemas.ts';

export const paymentFileFields = [
  'reference',
  'takenOn',
  'amount',
  'net',
  'fee',
  'giftAid',
  'giftAidStatus',
  'type',
  'category',
  'status',
  'currency',
  'name',
  'firstName',
  'lastName',
  'email',
  'detail',
  'about',
  'payout',
  'payoutOn',
] as const;

export type PaymentFileField = (typeof paymentFileFields)[number];

export const paymentFileFieldLabels: Readonly<Record<PaymentFileField, string>> = {
  reference: 'Payment reference',
  takenOn: 'Day of the payment',
  amount: 'Amount before fees',
  net: 'Amount after fees',
  fee: 'Fee',
  giftAid: 'Gift Aid the site claimed',
  giftAidStatus: 'Whether the site claimed it',
  type: 'Type of payment',
  category: 'What was paid for',
  status: 'Status',
  currency: 'Currency',
  name: 'Donor’s name',
  firstName: 'Donor’s first name',
  lastName: 'Donor’s last name',
  email: 'Donor’s email address',
  detail: 'Page or message',
  about: 'Payment a refund is for',
  payout: 'Payout reference',
  payoutOn: 'Day of the payout',
};

type Headings = Readonly<Record<PaymentFileField, readonly string[]>>;

/**
 * Words a heading is known by, the best first. They are guesses, which a
 * person sees and can change.
 */
const headings: Headings = {
  reference: [
    'donation reference',
    'donation ref',
    'donation id',
    'transaction id',
    'transaction reference',
    'order reference',
    'reference',
    'id',
  ],
  takenOn: ['donation date', 'transaction date', 'date', 'created', 'date created'],
  amount: [
    'gross',
    'donation amount',
    'gross amount',
    'amount',
    'donation',
    'donation value',
    'gross donation amount',
  ],
  net: ['net', 'net amount', 'net donation amount', 'amount paid', 'total net'],
  fee: ['fee', 'fees', 'total fees', 'processing fee', 'transaction fee', 'platform fee'],
  giftAid: [
    'gift aid amount',
    'gift aid value',
    'gift aid',
    'gift aid reclaim',
    'estimated gift aid',
  ],
  giftAidStatus: ['gift aid status'],
  type: ['type', 'transaction type', 'payment type', 'donation type'],
  category: ['payment category'],
  status: ['status', 'payment status', 'donation status'],
  currency: ['currency', 'currency code', 'donation currency'],
  name: ['name', 'donor name', 'donor', 'donor full name', 'supporter name', 'full name'],
  firstName: ['donor first name', 'first name', 'donor firstname', 'firstname', 'forename'],
  lastName: [
    'donor last name',
    'last name',
    'donor surname',
    'donor lastname',
    'surname',
    'lastname',
  ],
  email: ['from email address', 'donor email', 'donor email address', 'email', 'email address'],
  detail: [
    'fundraising page title',
    'page title',
    'fundraising page',
    'campaign name',
    'event name',
    'item title',
    'subject',
    'message',
    'donor message',
  ],
  about: ['reference txn id', 'original reference', 'original donation reference'],
  payout: [
    'payment reference',
    'payment ref',
    'payout reference',
    'payout id',
    'disbursement reference',
    'disbursement id',
    'bank reference',
  ],
  payoutOn: ['payment date', 'payout date', 'disbursement date', 'date paid', 'paid on'],
};

/** JustGiving's own headings, from the lists of columns it publishes. */
const justGiving: Headings = {
  ...headings,
  amount: ['donation amount', 'donation auth amount', ...headings.amount],
  // What reached the bank. The other differs where a sponsor paid the fees.
  net: ['net donation amount paid', ...headings.net],
  fee: ['net total charges by justgiving', ...headings.fee],
  // Its Payment Type is the kind of card.
  type: ['type', 'transaction type', 'donation type'],
  status: ['transaction status', ...headings.status],
  currency: ['donation auth currency code', ...headings.currency],
  email: ['donor e-mail', ...headings.email],
  payout: ['donation payment reference', ...headings.payout],
  payoutOn: ['donation payment reference date', ...headings.payoutOn],
};

/** JustGiving pays Gift Aid by itself, with a report of its own that names the donations again. */
const justGivingAid: Headings = {
  ...justGiving,
  amount: ['gross gift aid payable', 'gross gift aid and transitional relief payable'],
  net: ['net gift aid amount paid'],
  fee: ['net total charges by justgiving'],
  giftAid: [],
  payout: ['gift aid payment reference'],
  payoutOn: ['gift aid payment reference date'],
};

/** Enthuse's own headings: its payments report, then its older one. */
const enthuse: Headings = {
  ...headings,
  reference: ['payment id', 'transaction reference', ...headings.reference],
  // The day the donor paid, and not the day of the payout.
  takenOn: ['payment date', ...headings.takenOn],
  amount: ['payment amount', ...headings.amount],
  net: ['payout net amount', 'net payment amount', ...headings.net],
  // Its Payment Type is a card or a Direct Debit.
  type: ['payment transaction type', 'transaction type', 'type'],
  currency: ['payment currency', ...headings.currency],
  firstName: ['supporter first name', ...headings.firstName],
  lastName: ['supporter last name', ...headings.lastName],
  email: ['supporter email', ...headings.email],
  payout: ['payout id', 'payout reference', 'payout external id', 'disbursement reference'],
  payoutOn: ['payout paid on', 'payout date', 'disbursement date', 'date paid', 'paid on'],
};

const plain = (heading: string): string =>
  heading
    .trim()
    .toLowerCase()
    .replaceAll(/[_\s]+/g, ' ');

/** Whether a file is JustGiving's report of the Gift Aid it paid, whose rows are Gift Aid and no gift. */
export const isGiftAidReport = (platform: FilePlatform, row: readonly string[]): boolean =>
  platform === 'justgiving' &&
  row.some((heading) =>
    [...justGivingAid.amount, ...justGivingAid.net, ...justGivingAid.payout].includes(
      plain(heading),
    ),
  );

/** Which column each part of a payment is probably in, by its heading. */
export function guessPaymentColumns(
  row: readonly string[],
  platform: FilePlatform,
): Partial<Record<PaymentFileField, number>> {
  const words = row.map(plain);
  const known = isGiftAidReport(platform, row)
    ? justGivingAid
    : { justgiving: justGiving, enthuse, paypal: headings }[platform];
  const found: Partial<Record<PaymentFileField, number>> = {};
  for (const field of paymentFileFields) {
    const at = known[field].map((heading) => words.indexOf(heading)).find((each) => each !== -1);
    if (at !== undefined) found[field] = at;
  }
  // JustGiving's donation report says what Gift Aid is still to be claimed, not what came.
  if (platform === 'justgiving' && words.includes('donation auth amount')) delete found.giftAid;
  return found;
}

/** An amount that may be below zero, as `-5.00`, `5.00-` or `(5.00)`; null where it is not one. */
export function readSignedAmount(value: string, digits: number): number | null {
  const text = value.trim().replaceAll('−', '-');
  const below = /^\(.*\)$/.test(text) || /^[^\d-]*-/.test(text) || text.endsWith('-');
  const size = readAmount(text.replaceAll(/[()-]/g, ''), digits);
  return size === null ? null : below && size !== 0 ? -size : size;
}

/**
 * A site takes back the Gift Aid on a donation it refunded. The two others
 * are money in a payout that was no gift, such as a ticket.
 */
export const paymentFileKinds = [
  'payment',
  'refund',
  'dispute',
  'dispute_won',
  'gift_aid',
  'gift_aid_back',
  'other_in',
  'other_out',
] as const;

export type PaymentFileKind = (typeof paymentFileKinds)[number];

/** Whether a row is money that went out. Its amount is above zero either way. */
export const wentOut = (kind: PaymentFileKind): boolean =>
  kind === 'refund' || kind === 'dispute' || kind === 'gift_aid_back' || kind === 'other_out';

const GIFT_AID = /\bgift ?aid\b|\btax reclaim\b/i;
const DISPUTE = /dispute|charge ?back/i;
const BACK = /refund|reversal|reversed/i;
/** Movements in PayPal's own file that are about its balance and not about a donor. */
const PAYPAL_OWN =
  /withdrawal|transfer|conversion|\bhold\b|release|authori[sz]ation|\bfee\b|deposit|reserve/i;
/** A file can list payments that never went through. */
const NOT_DONE = /fail|cancel|declin|pending|denied|expired|unpaid|incomplete/i;
/** What Enthuse sells beside taking donations. */
const SOLD = /ticket|merchandise|product|shop|registration|\bentry\b|auction|raffle/i;

/**
 * What a row is, or null for one that is nothing to do with a donor or never
 * went through. `unclear` is a dispute in a file that puts no sign on money
 * going out: it may have been lost or won.
 */
export function paymentFileKind(
  platform: FilePlatform,
  {
    type,
    status,
    category = '',
    amountMinor,
    below = amountMinor < 0,
    signed = below,
  }: {
    type: string;
    status: string;
    category?: string;
    amountMinor: number;
    /** Whether the amount, or what is left of it after fees, is below zero. */
    below?: boolean;
    /** Whether the file writes money that went out below zero, so that anything above came in. */
    signed?: boolean;
  },
): PaymentFileKind | 'unclear' | null {
  if (NOT_DONE.test(status)) return null;
  if (platform === 'paypal') {
    // Its fee for a chargeback, and its own holds, are no donor's money.
    if (/\bfee\b|\bhold\b/i.test(type)) return null;
    if (DISPUTE.test(type)) return amountMinor < 0 ? 'dispute' : 'dispute_won';
    // A payment later given back says so in its status. The refund has a row of its own.
    if (BACK.test(type)) {
      return amountMinor < 0 ? 'refund' : /revers/i.test(type) ? 'dispute_won' : null;
    }
    return amountMinor < 0 || PAYPAL_OWN.test(type) ? null : 'payment';
  }
  // A refund that failed is the donor's money back with the charity.
  const returned = /fail\w* refund|refund fail/i.test(type);
  if (!returned && NOT_DONE.test(type)) return null;
  if (GIFT_AID.test(type)) return amountMinor > 0 ? 'gift_aid' : 'gift_aid_back';
  if (returned) return asSold('dispute_won', category);
  const cameIn = signed && !below;
  if (DISPUTE.test(type)) {
    if (!signed) return 'unclear';
    return asSold(cameIn ? 'dispute_won' : 'dispute', category);
  }
  if (BACK.test(type)) return asSold(cameIn ? 'dispute_won' : 'refund', category);
  // A donation later given back can say so in its status. The refund then has a row of its own.
  const back = amountMinor < 0 || (BACK.test(status) && !cameIn);
  return asSold(back ? 'refund' : 'payment', category);
}

/** What a row is once what was paid for is known: a ticket is no gift. */
export const asSold = (kind: PaymentFileKind, category: string): PaymentFileKind =>
  SOLD.test(category) ? (wentOut(kind) ? 'other_out' : 'other_in') : kind;

/** Leaves room for what is added to tell a refund or Gift Aid from the payment it is about. */
export const PAYMENT_REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._:/#-]{0,59}$/;

const reference = shaped(PAYMENT_REFERENCE_PATTERN, fundraisingMessages.fileReference);

export const paymentFileRowSchema = z.strictObject({
  kind: z.enum(paymentFileKinds),
  reference,
  /** The payment a refund is for, where the file says and it is not the same reference. */
  about: reference.nullable(),
  takenOn: day(fundraisingMessages.receivedOn),
  /** Before the fee. Above zero whichever way it went; the kind says which. */
  amountMinor: amount(fundraisingMessages.amount),
  /** Above zero for what the site kept, below for what it gave back. */
  feeMinor: z.int().min(-100_000_000_000).max(100_000_000_000),
  /** Gift Aid paid with it, where that has no row of its own. */
  giftAidMinor: amount(fundraisingMessages.amount, 0),
  /** Whether the site says it has not claimed Gift Aid on this one, so that the charity still can. */
  giftAidLeft: z.boolean(),
  payerName: optionalLine(200),
  payerEmail: optionalLine(254),
  detail: optionalLine(300),
  payout: z.strictObject({ reference, on: day(fundraisingMessages.paidInOn) }).nullable(),
});

export type PaymentFileRow = z.infer<typeof paymentFileRowSchema>;

/** What a payout is called that the file does not name, where somebody said which day it arrived. */
export const unnamedPayout = (arrivedOn: string, first: string): string =>
  `${arrivedOn} ${first}`.slice(0, 60).trimEnd();

/** Whether a payout has the name we gave it, and not one of the site's own. */
export const isUnnamedPayout = (payout: string): boolean => /^\d{4}-\d{2}-\d{2} /.test(payout);

/** What an entry is kept under before its payout is known. */
export function entryIdOf(
  platform: FilePlatform,
  kind: PaymentFileKind,
  {
    reference: ref,
    takenOn,
    amountMinor,
  }: Pick<PaymentFileRow, 'reference' | 'takenOn' | 'amountMinor'>,
): string {
  // PayPal gives a refund a reference of its own. The sites use the donation's.
  if (kind === 'payment' || platform === 'paypal') return ref;
  const id = `${ref}/${kind.replaceAll('_', '-')}`;
  // A gift can be given back a part at a time, so the reference alone does not tell two apart.
  return kind === 'gift_aid' ? id : `${id}/${takenOn.replaceAll('-', '')}/${String(amountMinor)}`;
}

/**
 * What each entry is kept under, so that the same row is never taken in
 * twice. JustGiving gives every refund the day of the donation, so two of the
 * same size are told apart by the payouts they came out of.
 */
export function fullIdOf(
  platform: FilePlatform,
  kind: PaymentFileKind,
  row: Pick<PaymentFileRow, 'reference' | 'takenOn' | 'amountMinor' | 'payout'>,
): string {
  const id = entryIdOf(platform, kind, row);
  return row.payout === null ||
    platform === 'paypal' ||
    kind === 'payment' ||
    kind === 'gift_aid' ||
    isUnnamedPayout(row.payout.reference)
    ? id
    : `${id}/${row.payout.reference}`;
}

export const paymentFileSchema = z
  .strictObject({
    fileName: line(200, fundraisingMessages.importName),
    platform: z.enum(filePlatforms),
    currency: currencySchema,
    methodKey: keyOf(fundraisingMessages.method),
    campaignId: idSchema.nullable(),
    fundId: idSchema.nullable(),
    /** Whether the site claims Gift Aid on what it takes, so that nobody claims it again. */
    claimsGiftAid: z.boolean(),
    /** Whether a donor is emailed a receipt when a row is recorded as their gift. */
    receipts: z.boolean(),
    rows: z
      .array(paymentFileRowSchema)
      .min(1, says(fundraisingMessages.fileRows))
      .max(MAX_IMPORT_ROWS, says(fundraisingMessages.fileRows)),
  })
  .refine(
    ({ platform, rows }) =>
      new Set(rows.map((row) => fullIdOf(platform, row.kind, row))).size === rows.length,
    { path: ['rows'], ...says(fundraisingMessages.fileRepeats) },
  )
  .refine(
    ({ claimsGiftAid, rows }) =>
      claimsGiftAid ||
      rows.every(
        (row) => row.giftAidMinor === 0 && row.kind !== 'gift_aid' && row.kind !== 'gift_aid_back',
      ),
    { path: ['rows'], ...says(fundraisingMessages.fileGiftAid) },
  )
  .refine(
    ({ rows }) =>
      rows.every((row) => !row.giftAidLeft || (row.kind === 'payment' && row.giftAidMinor === 0)),
    { path: ['rows'], ...says(fundraisingMessages.fileGiftAidLeft) },
  );

export type PaymentFile = z.infer<typeof paymentFileSchema>;

export const paymentFileTakenSchema = z.object({
  id: idSchema,
  fileName: z.string(),
  platform: z.enum(filePlatforms),
  /** Rows taken in. Those that were here already are left as they are. */
  taken: z.int(),
  at: timestampSchema,
});

export type PaymentFileTaken = z.infer<typeof paymentFileTakenSchema>;

export const paymentFileListSchema = z.object({ files: z.array(paymentFileTakenSchema) });

export type PaymentFileList = z.infer<typeof paymentFileListSchema>;

/** Why a file is refused that puts a gift in a payout and it has reached the bank already. */
export const paidInByHand = (reference: string, arrivedOn: string): string =>
  `This file says which payout some gifts were in, and you have already paid them in by hand${
    reference === '' ? '' : ` as ${reference}`
  }, which reached the bank on ${formatDay(arrivedOn)}. Undo that paying-in first, then take the file in again. If it cannot be undone, leave those gifts out of the file.`;

/** Why a file is refused that says a site claimed on gifts somebody is about to claim on. */
export const claimingThere = (references: readonly string[]): string =>
  `This file says the site has claimed Gift Aid on gifts that are on the claim you are making up: ${references
    .slice(0, 5)
    .join(', ')}${
    references.length > 5 ? ` and ${String(references.length - 5)} more` : ''
  }. Take them off that claim, or delete it, then take the file in again.`;

/** Why a file is refused that adds to a payout whose sums are fixed. */
export const payoutIsSettled = (reference: string): string =>
  `Payout ${reference} has gone to your accounts package already, so nothing more can go in it. If it went in an accounts file, take that file back first. If it went to a linked package, void it there. Fairfold looks once a day, and takes this file in once it has seen that. It does not send the payout again, so enter the new sum there yourself.`;

/** Why a file is refused that has rows for a payout it cannot add to. */
export const payoutIsAnother = (reference: string): string =>
  `Payout ${reference} came through a connected service, or is in another currency, so nothing in this file can go in it. Leave its rows out of the file.`;
