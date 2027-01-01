// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Expenses: what volunteering cost someone, claimed by them or for them. A
// member checks a claim against its receipts and asks for approval; another
// member approves or refuses it through the shared approvals. Fairfold pays
// nobody: a member records the day it was paid (ADR 0041).

import { idSchema } from '@pixel-scientists/domain';
import { fileViewSchema, type FileType } from '@pixel-scientists/domain/files';
import { z } from 'zod';

import { says, volunteersMessages } from './messages.ts';
import { personSchema } from './people.ts';
import {
  amountMinorSchema,
  countSchema,
  cursorSchema,
  daySchema,
  optionalLine,
  pageOf,
  paragraphs,
  timestampSchema,
} from './schemas.ts';

export const claimStatuses = [
  'claimed',
  'returned',
  'asked',
  'approved',
  'refused',
  'paid',
  'withdrawn',
] as const;

export type ClaimStatus = (typeof claimStatuses)[number];

export const claimWarnings = [
  /** The same day, kind and amount is on another claim of theirs, or on this one already. */
  'repeated',
  /** Before the day they started volunteering. */
  'early',
  /** More than a year before it was claimed. */
  'old',
  'not_started',
  'above_usual',
  /** They have no earlier claims, and it is far above what others claim. */
  'above_others',
] as const;

export type ClaimWarning = (typeof claimWarnings)[number];

export const MAX_CLAIM_ITEMS = 50;

/** What a receipt may be: a photograph, a scan or a PDF somebody was emailed. */
export const receiptTypes = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const satisfies readonly FileType[];

/** The most receipts one claim holds. */
export const MAX_RECEIPTS = 20;

/** A photograph or PDF of a receipt, kept with the claim and not with one line of it. */
export const receiptSchema = fileViewSchema;

export const claimItemInputSchema = z.strictObject({
  kindId: idSchema,
  spentOn: z.iso.date(says(volunteersMessages.spentOn)),
  detail: optionalLine(200),
  /** How many, for a kind paid at a rate. The server works out the amount. */
  quantity: z
    .int(says(volunteersMessages.miles))
    .min(1, says(volunteersMessages.miles))
    .max(100_000, says(volunteersMessages.miles))
    .nullable(),
  /** The amount, for a kind with no rate; ignored for one with a rate. */
  amountMinor: amountMinorSchema.nullable(),
});

export type ClaimItemInput = z.infer<typeof claimItemInputSchema>;

export const claimFields = {
  note: paragraphs(1000),
  items: z
    .array(claimItemInputSchema)
    .min(1, says(volunteersMessages.expenseItems))
    .max(MAX_CLAIM_ITEMS),
};

export const claimInputSchema = z.strictObject({ volunteerId: idSchema, ...claimFields });

export type ClaimInput = z.infer<typeof claimInputSchema>;

export const claimChangeSchema = z.strictObject(claimFields);

export type ClaimChange = z.infer<typeof claimChangeSchema>;

export const claimQuerySchema = z.strictObject({
  status: z.enum(claimStatuses).optional(),
  volunteer: idSchema.optional(),
  cursor: cursorSchema.optional(),
});

export type ClaimQuery = z.infer<typeof claimQuerySchema>;

const claimShape = {
  id: idSchema,
  volunteerId: idSchema,
  person: personSchema,
  status: z.enum(claimStatuses),
  currency: z.string(),
  totalMinor: amountMinorSchema,
  items: countSchema,
  claimedAt: timestampSchema,
  paidOn: daySchema.nullable(),
};

export const claimSummarySchema = z.object(claimShape);

export type ClaimSummary = z.infer<typeof claimSummarySchema>;

export const claimPageSchema = z.object({
  /** How many claims are at each step, whatever the filter. */
  counts: z.object({ claimed: countSchema, asked: countSchema, approved: countSchema }),
  ...pageOf(claimSummarySchema).shape,
});

export type ClaimPage = z.infer<typeof claimPageSchema>;

export const claimItemSchema = z.object({
  id: idSchema,
  kind: z.object({ id: idSchema, name: z.string(), unit: z.string() }),
  spentOn: daySchema,
  detail: z.string(),
  quantity: z.int().nullable(),
  amountMinor: amountMinorSchema,
  receiptSeen: z.boolean(),
});

export type ClaimItem = z.infer<typeof claimItemSchema>;

export const claimSchema = z.object({
  ...claimShape,
  note: z.string(),
  returnNote: z.string(),
  lines: z.array(claimItemSchema),
  /** What it said when it was last sent back and then changed. */
  before: z
    .object({
      changedAt: timestampSchema,
      /** Each line in words. Empty when the lines stayed as they were. */
      lines: z.array(z.string()),
      /** Why it was sent back. */
      returnNote: z.string(),
    })
    .nullable(),
  /** What to look at twice before it is settled, each with the line it is about, in words. */
  warnings: z.array(z.object({ kind: z.enum(claimWarnings), line: z.string().nullable() })),
  receipts: z.array(receiptSchema),
  paidReference: z.string(),
  approval: z
    .object({
      requestId: idSchema,
      status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']),
      approvals: countSchema,
      requiredApprovals: countSchema,
      /** The member who checked it. */
      askedBy: z.string().nullable(),
      askedAt: timestampSchema,
      /** Whether the caller may approve or refuse it now. */
      canDecide: z.boolean(),
      /** Whether the caller asked for it, so may take the request back. */
      own: z.boolean(),
    })
    .nullable(),
  updatedAt: timestampSchema,
});

export type Claim = z.infer<typeof claimSchema>;

export const returnClaimSchema = z.strictObject({
  note: paragraphs(500).refine((note) => note !== '', says(volunteersMessages.returnNote)),
});

/** Asking for approval, with the lines whose receipts the member has seen. */
export const checkClaimSchema = z.strictObject({
  receiptsSeen: z.array(idSchema).max(MAX_CLAIM_ITEMS),
});

export const decideClaimSchema = z.strictObject({
  outcome: z.enum(['approve', 'refuse']),
});

export type DecideClaim = z.infer<typeof decideClaimSchema>;

export const payClaimSchema = z.strictObject({
  paidOn: z.iso.date(says(volunteersMessages.paidOn)),
  /** Whatever finds the payment again, such as a bank reference. */
  reference: optionalLine(60),
});

export type PayClaim = z.infer<typeof payClaimSchema>;
