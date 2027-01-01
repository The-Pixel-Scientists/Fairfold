// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What members owe and what they have paid (ADR 0041): amounts asked for and
// amounts received, entered by hand from the organisation's own bank record.
// Fairfold takes no payment and keeps no bank or card details. A payment is
// never changed: a refund, or an entry put right, is an entry of its own.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { MAX_BULK, memberLabelSchema } from './members.ts';
import { membershipMessages, says } from './messages.ts';
import {
  amountMinorSchema,
  countSchema,
  cursorSchema,
  daySchema,
  line,
  namedSchema,
  optionalLine,
  pageOf,
  timestampSchema,
} from './schemas.ts';

export const chargeKinds = ['subscription', 'joining', 'event', 'other'] as const;

export type ChargeKind = (typeof chargeKinds)[number];

export const chargeStatuses = ['open', 'paid', 'written_off', 'cancelled'] as const;

export type ChargeStatus = (typeof chargeStatuses)[number];

export const paymentKinds = ['payment', 'refund', 'correction'] as const;

export type PaymentKind = (typeof paymentKinds)[number];

export const paymentSchema = z.object({
  id: idSchema,
  kind: z.enum(paymentKinds),
  /** Below nought for a refund, or an entry that takes back a mistake. */
  amountMinor: z.int(),
  paidOn: daySchema,
  method: z.string().nullable(),
  reference: z.string(),
  /** Whether a later entry took it back. */
  takenBack: z.boolean(),
  recordedBy: z.string().nullable(),
  recordedAt: timestampSchema,
});

export type Payment = z.infer<typeof paymentSchema>;

const chargeShape = {
  id: idSchema,
  member: memberLabelSchema,
  kind: z.enum(chargeKinds),
  words: z.string(),
  amountMinor: countSchema,
  paidMinor: z.int(),
  /** What is still to come, and nothing once it is settled. */
  owedMinor: countSchema,
  currency: z.string(),
  dueOn: daySchema,
  overdue: z.boolean(),
  status: z.enum(chargeStatuses),
  settledOn: daySchema.nullable(),
  coversFrom: daySchema.nullable(),
  coversTo: daySchema.nullable(),
};

export const chargeSummarySchema = z.object(chargeShape);

export type ChargeSummary = z.infer<typeof chargeSummarySchema>;

export const chargeSchema = z.object({
  ...chargeShape,
  grade: namedSchema.nullable(),
  writeOffReason: z.string().nullable(),
  /** Whether it has made the term it was for. */
  madeTerm: z.boolean(),
  payments: z.array(paymentSchema),
  askedAt: timestampSchema,
  /** Null where Fairfold asked for it when a renewal came round. */
  askedBy: z.string().nullable(),
  /** When it last changed, for a save made from an older copy (ADR 0089). */
  updatedAt: timestampSchema,
});

export type Charge = z.infer<typeof chargeSchema>;

export const chargeQuerySchema = z.strictObject({
  words: z.string().trim().max(100).optional(),
  member: idSchema.optional(),
  /**
   * `overdue` for what is still owed past its day, and `ahead` for what
   * somebody paid towards a term they left before it began.
   */
  status: z.enum([...chargeStatuses, 'overdue', 'ahead']).optional(),
  kind: z.enum(chargeKinds).optional(),
  cursor: cursorSchema.optional(),
});

export type ChargeQuery = z.infer<typeof chargeQuerySchema>;

export const chargePageSchema = z.object({
  ...pageOf(chargeSummarySchema).shape,
  currency: z.string(),
  /** Over everything the search finds, not only this page. */
  owedMinor: countSchema,
  overdueMinor: countSchema,
});

export type ChargePage = z.infer<typeof chargePageSchema>;

const asked = amountMinorSchema.refine((value) => value > 0, says(membershipMessages.money));

const dueOn = z.iso.date(says(membershipMessages.dueOn));

/** Money asked of members for something that is not a subscription. */
export const chargeInputSchema = z.strictObject({
  memberIds: z
    .array(idSchema)
    .min(1, says(membershipMessages.members))
    .max(MAX_BULK, says(membershipMessages.members)),
  words: line(200, membershipMessages.chargeWords),
  amountMinor: asked,
  dueOn,
});

export type ChargeInput = z.infer<typeof chargeInputSchema>;

export const chargeChangeSchema = z.strictObject({
  words: line(200, membershipMessages.chargeWords),
  amountMinor: asked,
  dueOn,
});

export type ChargeChange = z.infer<typeof chargeChangeSchema>;

const paidShape = {
  paidOn: z.iso.date(says(membershipMessages.paidOn)),
  methodId: idSchema.nullable(),
  /** What finds it on the bank statement. */
  reference: optionalLine(100),
};

const chargeIds = z
  .array(idSchema)
  .min(1, says(membershipMessages.charges))
  .max(MAX_BULK, says(membershipMessages.charges));

/** Several amounts, each paid in full on one day. */
export const payChargesSchema = z.strictObject({ chargeIds, ...paidShape });

export type PayCharges = z.infer<typeof payChargesSchema>;

export const paymentInputSchema = z.strictObject({ amountMinor: asked, ...paidShape });

export type PaymentInput = z.infer<typeof paymentInputSchema>;

export const refundInputSchema = z.strictObject({ amountMinor: asked, ...paidShape });

export const writeOffSchema = z.strictObject({
  chargeIds,
  reasonId: idSchema,
  /** Whether a subscription still gives the term it was for, as when a fee is waived. */
  countsAsPaid: z.boolean(),
});

export type WriteOff = z.infer<typeof writeOffSchema>;
