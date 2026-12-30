// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments matched to the lines of a bank's export (ADR 0122). The browser
// reads the file and finds the payments, so the rest of the statement never
// leaves the member's computer. Only a line the member matches is sent: its
// day, its amount and the payments it paid, never the bank's own words.
//
// A match says what the bank did. It changes no payment, run or paid date.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { amount, day } from './fields.ts';
import { financeMessages, says } from './messages.ts';
import { sourceSchema } from './schemas.ts';

/** The lines matched at a time. */
export const MAX_BANK_LINES = 200;

/** The payments matched at a time, over all the lines. */
export const MAX_BANK_MATCHES = 1000;

/** The payments read at a time: a longer span is cut short, and says so. */
export const MAX_BANK_PAYMENTS = 5000;

/** The longest span read: a year's file, with two months on each side of it. */
export const MAX_BANK_DAYS = 500;

/** How many days a bank line may be dated from its payment's day before somebody must look at it. */
export const BANK_NEAR_DAYS = 10;

/** The reference a payment has on a bank statement: 12 characters from its request's id. */
export const bankReferenceOf = (requestId: string): string =>
  `FF${requestId.replaceAll('-', '').slice(0, 10).toUpperCase()}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const date = z.iso.date();
const time = z.iso.datetime();

export const bankQuerySchema = z
  .strictObject({
    /** The first day to read. Left out, 90 days before the last. */
    from: date.optional(),
    /** The last day to read. Left out, today. */
    to: date.optional(),
  })
  .refine(
    ({ from, to }) =>
      from === undefined ||
      to === undefined ||
      (from <= to && Date.parse(to) - Date.parse(from) <= MAX_BANK_DAYS * DAY_MS),
    { ...says(financeMessages.bankDays), path: ['to'] },
  );

export type BankQuery = z.infer<typeof bankQuerySchema>;

/** A payment that a line of the bank's export may be for. */
export const bankPaymentSchema = z.object({
  requestId: idSchema,
  /** The reference the payment file gives the bank, which its export may show. */
  reference: z.string(),
  payeePartyId: idSchema,
  payeeName: z.string(),
  amountMinor: z.int(),
  currency: currencySchema,
  source: sourceSchema,
  runId: idSchema,
  /** The day the run was recorded as paid, or null for a run released and not yet recorded. */
  paidOn: date.nullable(),
  /** The day the bank sent the money back, where it did. */
  cameBackOn: date.nullable(),
  /** The bank line it is matched to. */
  lineId: idSchema.nullable(),
});

export type BankPayment = z.infer<typeof bankPaymentSchema>;

/** A line matched to the payments it paid. */
export const bankLineSchema = z.object({
  id: idSchema,
  /** The day the bank says the money left. */
  leftOn: date,
  amountMinor: z.int(),
  currency: currencySchema,
  /** Who matched it, where they are still a member. */
  matchedBy: z.string().nullable(),
  matchedAt: time,
  payments: z.array(
    z.object({
      requestId: idSchema,
      reference: z.string(),
      payeeName: z.string(),
      amountMinor: z.int(),
      currency: currencySchema,
      paidOn: date.nullable(),
    }),
  ),
});

export type BankLine = z.infer<typeof bankLineSchema>;

export const bankSchema = z.object({
  /** The organisation's own currency. */
  currency: currencySchema,
  /** The currencies it has made payments in, its own first. */
  currencies: z.array(currencySchema),
  from: date,
  to: date,
  /** Payments recorded as paid between the two days, and those in a run released and not yet paid. */
  payments: z.array(bankPaymentSchema),
  /**
   * The lines matched whose money left between the two days, newest first. With
   * no days asked for, those matched in the last 90 days, whenever the money left.
   */
  lines: z.array(bankLineSchema),
  /** Whether there were more payments, or more matched lines, than are listed. */
  truncated: z.boolean(),
});

export type Bank = z.infer<typeof bankSchema>;

export const bankMatchesSchema = z
  .strictObject({
    currency: currencySchema,
    lines: z
      .array(
        z.strictObject({
          leftOn: day(financeMessages.bankLeftOn),
          amountMinor: amount(financeMessages.bankAmount),
          requestIds: z.array(idSchema).min(1, says(financeMessages.bankMatches)),
          /** The member has seen that the bank's amount is not the payments' amount. */
          differs: z.boolean(),
          /** The member has seen that the bank's day is more than ten days from a payment's. */
          farApart: z.boolean().default(false),
        }),
      )
      .min(1, says(financeMessages.bankMatches))
      .max(MAX_BANK_LINES, says(financeMessages.bankMatches)),
  })
  .refine(
    ({ lines }) => lines.reduce((sum, line) => sum + line.requestIds.length, 0) <= MAX_BANK_MATCHES,
    { ...says(financeMessages.bankMatches), path: ['lines'] },
  )
  .refine(
    ({ lines }) => {
      const ids = lines.flatMap((line) => line.requestIds);
      return new Set(ids).size === ids.length;
    },
    { ...says(financeMessages.bankTwice), path: ['lines'] },
  );

export type BankMatches = z.input<typeof bankMatchesSchema>;

/** What was matched or undone. */
export const bankDoneSchema = z.object({
  lines: z.int(),
  payments: z.int(),
});

export type BankDone = z.infer<typeof bankDoneSchema>;

const base = { audience: 'console', module: 'finance', scope: 'tenant' } as const;
const readPayments = { ...base, permission: 'finance.payments.read' } as const;
const prepare = { ...base, permission: 'finance.payment_runs.prepare' } as const;

export const getBank = defineRoute({
  ...readPayments,
  method: 'GET',
  path: '/console/payments/bank',
  summary: 'Read the payments made between two dates, and the bank lines matched to them',
  query: bankQuerySchema,
  responses: { 200: bankSchema },
});

export const matchBankLines = defineRoute({
  ...prepare,
  method: 'POST',
  idempotent: true,
  path: '/console/payments/bank/matches',
  summary: "Match lines of the bank's export to the payments they paid",
  body: bankMatchesSchema,
  responses: { 200: bankDoneSchema },
});

export const unmatchBankLine = defineRoute({
  ...prepare,
  method: 'POST',
  path: '/console/payments/bank/lines/:lineId/undo',
  summary: 'Undo a match between a bank line and its payments',
  params: z.strictObject({ lineId: idSchema }),
  responses: { 200: bankDoneSchema },
});

export const bankRoutes = { getBank, matchBankLines, unmatchBankLine } as const;
