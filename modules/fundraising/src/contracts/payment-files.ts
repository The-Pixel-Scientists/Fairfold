// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Files from a giving site, or from PayPal for a charity that has not
// connected it (ADR 0103). The browser reads the file. Its rows then wait
// to be checked, as a payment service's do, and a payout the file names is
// matched to the bank in the same way.

import { idSchema } from '@pixel-scientists/domain';
import { columnsNamed, currencySchema } from '@pixel-scientists/domain/platform';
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
  'type',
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
  type: 'Type of payment',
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

/** Words a heading is known by. They are guesses, which a person sees and can change. */
const headings: Readonly<Record<PaymentFileField, readonly string[]>> = {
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
  type: ['type', 'transaction type', 'payment type', 'donation type'],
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

/** Which column each part of a payment is probably in, by its heading. */
export const guessPaymentColumns = (
  row: readonly string[],
): Partial<Record<PaymentFileField, number>> => columnsNamed(row, headings);

/** An amount that may be below zero, as `-5.00`, `5.00-` or `(5.00)`; null where it is not one. */
export function readSignedAmount(value: string, digits: number): number | null {
  const text = value.trim().replaceAll('−', '-');
  const below = /^\(.*\)$/.test(text) || /^[^\d-]*-/.test(text) || text.endsWith('-');
  const size = readAmount(text.replaceAll(/[()-]/g, ''), digits);
  return size === null ? null : below && size !== 0 ? -size : size;
}

export const paymentFileKinds = ['payment', 'refund', 'gift_aid'] as const;

export type PaymentFileKind = (typeof paymentFileKinds)[number];

const GIFT_AID = /\bgift ?aid\b|\btax reclaim\b/i;
const BACK = /refund|reversal|reversed|charge ?back/i;
/** Movements in PayPal's own file that are about its balance and not about a donor. */
const PAYPAL_OWN =
  /withdrawal|transfer|conversion|\bhold\b|release|authori[sz]ation|\bfee\b|deposit|reserve/i;
/** A file can list payments that never went through. */
const NOT_DONE = /fail|cancel|declin|pending|denied|expired|unpaid|incomplete/i;

/** What a row is, or null for one that is nothing to do with a donor or never went through. */
export function paymentFileKind(
  platform: FilePlatform,
  { type, status, amountMinor }: { type: string; status: string; amountMinor: number },
): PaymentFileKind | null {
  if (NOT_DONE.test(status)) return null;
  if (platform !== 'paypal' && GIFT_AID.test(type)) return amountMinor > 0 ? 'gift_aid' : null;
  if (platform === 'paypal') {
    // A payment later given back says so in its status. The refund has a row of its own.
    if (BACK.test(type)) return amountMinor < 0 ? 'refund' : null;
    return amountMinor < 0 || PAYPAL_OWN.test(type) ? null : 'payment';
  }
  return amountMinor < 0 || BACK.test(type) || BACK.test(status) ? 'refund' : 'payment';
}

/** Leaves room for what is added to tell a refund or Gift Aid from the payment it is about. */
export const PAYMENT_REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._:/#-]{0,79}$/;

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
  payerName: optionalLine(200),
  payerEmail: optionalLine(254),
  detail: optionalLine(300),
  payout: z.strictObject({ reference, on: day(fundraisingMessages.paidInOn) }).nullable(),
});

export type PaymentFileRow = z.infer<typeof paymentFileRowSchema>;

/** What each entry is kept under, so that the same row is never taken in twice. */
export const entryIdOf = (
  platform: FilePlatform,
  kind: PaymentFileKind,
  { reference: ref }: Pick<PaymentFileRow, 'reference'>,
): string =>
  // PayPal gives a refund a reference of its own. The sites use the donation's.
  kind === 'payment' || platform === 'paypal' ? ref : `${ref}/${kind.replace('_', '-')}`;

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
      new Set(rows.map((row) => entryIdOf(platform, row.kind, row))).size === rows.length,
    { path: ['rows'], ...says(fundraisingMessages.fileRepeats) },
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
