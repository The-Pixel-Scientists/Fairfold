// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Matching Payments to the funder's own books (issue 206, migration 0302).
//
// - A finance system reference is the code the funder's finance system knows
//   a payee or a payment by, such as a supplier number or a ledger
//   transaction id. A grant's reference is the grant tool's (migration 0303)
//   and reaches the export through it.
// - The ledger export is a CSV file of the payments made, or the commitments
//   still to pay, between two dates, in a layout any ledger can import:
//   the funder chooses its columns and their order, and how it writes dates
//   and amounts. docs/admin/ledger-export.md documents every column.
//
// Exporting is a read of payees' names, so it is audited with its counts.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema, moneySchema } from '@pixel-scientists/domain/platform';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { financeMessages, says } from './messages.ts';

const date = z.iso.date();

/** A code a spreadsheet never reads as a formula: it starts with a letter or digit. */
export const REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$/;

export const referenceSchema = z
  .string()
  .trim()
  .refine((value) => REFERENCE_PATTERN.test(value), says(financeMessages.reference));

/** What a reference is for: a payee, or a payment request. */
export const referenceSubjects = ['payee', 'payment'] as const;

export type ReferenceSubject = (typeof referenceSubjects)[number];

export const referenceInputSchema = z.strictObject({
  /** Null takes the reference away. */
  reference: referenceSchema.nullable(),
});

export type ReferenceInput = z.input<typeof referenceInputSchema>;

export const referenceAnswerSchema = z.object({
  reference: z.string().nullable(),
  /** When it was last set; the start of 1970 where there is none. */
  updatedAt: z.iso.datetime(),
});

export type ReferenceAnswer = z.infer<typeof referenceAnswerSchema>;

/**
 * Every column the export can have, with its heading and what it holds.
 * The keys are the layout's, and stay as they are once shipped.
 */
export const ledgerColumns = {
  date: { heading: 'Date', about: 'The date paid for a payment, the date due for a commitment.' },
  kind: {
    heading: 'Type',
    about: '"Payment", "Returned" for a payment the bank sent back, "Repayment" or "Commitment".',
  },
  due_on: { heading: 'Due date', about: 'When the payment was or is due.' },
  paid_on: {
    heading: 'Paid date',
    about:
      'When the bank paid it, or the money came back or the repayment arrived; empty for a commitment.',
  },
  amount: {
    heading: 'Amount',
    about: 'With decimals, or in pence or cents, as chosen. A return or a repayment is negative.',
  },
  currency: { heading: 'Currency', about: 'The ISO 4217 code, such as GBP.' },
  payee_name: { heading: 'Payee', about: 'The name of the organisation or person paid.' },
  payee_id: { heading: 'Payee id', about: "Fairfold's id for the payee." },
  payee_reference: {
    heading: 'Payee reference',
    about: "Your finance system's code for the payee, such as a supplier number.",
  },
  grant_id: {
    heading: 'Grant id',
    about: "Fairfold's id for the grant, where the payment is for one.",
  },
  grant_reference: {
    heading: 'Grant reference',
    about: "Your finance system's code for the grant, such as a project code.",
  },
  instalment_id: { heading: 'Instalment id', about: "Fairfold's id for the grant's instalment." },
  payment_id: {
    heading: 'Payment id',
    about: "Fairfold's id for the payment; empty for a commitment not yet sent.",
  },
  payment_reference: {
    heading: 'Payment reference',
    about:
      "Your finance system's code for the payment, such as a transaction id, or the reference recorded with a repayment.",
  },
  basis: {
    heading: 'Basis',
    about: '"Liability" or "Contingent", for a commitment; empty for a payment.',
  },
  status: {
    heading: 'Status',
    about:
      '"Paid", "Came back" for a return, "Received" for a repayment, or where a commitment stands: "Not sent", "Waiting" or "In a payment run".',
  },
} as const;

export type LedgerColumn = keyof typeof ledgerColumns;

export const ledgerColumnKeys = Object.keys(ledgerColumns) as [LedgerColumn, ...LedgerColumn[]];

export const ledgerDateFormats = { iso: '2027-03-31', uk: '31/03/2027' } as const;
export const ledgerAmountFormats = { pounds: '1250.00', pence: '125000' } as const;

export const ledgerLayoutSchema = z
  .strictObject({
    columns: z
      .array(z.enum(ledgerColumnKeys), says(financeMessages.ledgerColumns))
      .min(1, says(financeMessages.ledgerColumns))
      .max(16, says(financeMessages.ledgerColumns)),
    dateFormat: z.enum(Object.keys(ledgerDateFormats) as ['iso', 'uk']),
    amountFormat: z.enum(Object.keys(ledgerAmountFormats) as ['pounds', 'pence']),
    header: z.boolean(),
  })
  .refine((layout) => new Set(layout.columns).size === layout.columns.length, {
    ...says(financeMessages.ledgerColumns),
    path: ['columns'],
  });

export type LedgerLayout = z.infer<typeof ledgerLayoutSchema>;

/** The shipped layout, until the funder saves their own. */
export const DEFAULT_LEDGER_LAYOUT: LedgerLayout = {
  columns: [
    'date',
    'kind',
    'amount',
    'currency',
    'payee_name',
    'payee_reference',
    'grant_reference',
    'payment_reference',
    'payment_id',
  ],
  dateFormat: 'iso',
  amountFormat: 'pounds',
  header: true,
};

export const ledgerLayoutAnswerSchema = z.object({
  layout: ledgerLayoutSchema,
  /** False while the shipped layout is in use. */
  saved: z.boolean(),
  updatedAt: z.iso.datetime().nullable(),
});

export type LedgerLayoutAnswer = z.infer<typeof ledgerLayoutAnswerSchema>;

/** The most rows one export holds; a longer span is split by the member. */
export const MAX_EXPORT_ROWS = 20000;

export const ledgerExportQuerySchema = z
  .strictObject({
    what: z.enum(['payments', 'commitments']),
    from: date,
    to: date,
  })
  .refine(
    ({ from, to }) =>
      from <= to && Date.parse(to) - Date.parse(from) <= 5 * 366 * 24 * 60 * 60 * 1000,
    { ...says(financeMessages.ledgerDates), path: ['to'] },
  );

export type LedgerExportQuery = z.infer<typeof ledgerExportQuerySchema>;

/** One row of the export before it is laid out, for the page to show. */
export const ledgerRowSchema = z.object({
  kind: z.enum(['payment', 'returned', 'repayment', 'commitment']),
  dueOn: date,
  paidOn: date.nullable(),
  amountMinor: z.int(),
  /** The currency of the payment, repayment or grant (#144): rows of one export can differ. */
  currency: currencySchema,
  payeeId: idSchema,
  payeeName: z.string(),
  payeeReference: z.string().nullable(),
  grantId: idSchema.nullable(),
  grantReference: z.string().nullable(),
  instalmentId: idSchema.nullable(),
  paymentId: idSchema.nullable(),
  paymentReference: z.string().nullable(),
  /** When that was last set, for a save to say which one it changes; null where there is no payment yet. */
  paymentReferenceUpdatedAt: z.iso.datetime().nullable(),
  basis: z.enum(['liability', 'contingent']).nullable(),
  status: z.enum(['paid', 'came_back', 'received', 'not_sent', 'waiting', 'in_run']),
});

export type LedgerRow = z.infer<typeof ledgerRowSchema>;

export const ledgerExportSchema = z.object({
  filename: z.string(),
  /** The file itself, laid out as the funder chose. */
  csv: z.string(),
  rows: z.array(ledgerRowSchema),
  /** The rows' sum in each currency they are in, by currency code (#238). */
  totals: z.array(moneySchema),
  /** Whether more rows matched than MAX_EXPORT_ROWS: shorten the span. */
  truncated: z.boolean(),
});

export type LedgerExport = z.infer<typeof ledgerExportSchema>;

const base = { audience: 'console', module: 'finance', scope: 'tenant' } as const;
const readPayments = { ...base, permission: 'finance.payments.read' } as const;
const prepare = { ...base, permission: 'finance.payment_runs.prepare' } as const;
const payee = z.strictObject({ partyId: idSchema });
const payment = z.strictObject({ requestId: idSchema });

export const getPayeeReference = defineRoute({
  ...readPayments,
  method: 'GET',
  path: '/console/payments/payees/:partyId/reference',
  summary: "Read the finance system's reference for a payee",
  params: payee,
  responses: { 200: referenceAnswerSchema },
});

export const setPayeeReference = defineRoute({
  ...prepare,
  method: 'PUT',
  refusesStale: true,
  path: '/console/payments/payees/:partyId/reference',
  summary: "Set or take away the finance system's reference for a payee",
  params: payee,
  body: referenceInputSchema,
  responses: { 200: referenceAnswerSchema },
});

export const getPaymentReference = defineRoute({
  ...readPayments,
  method: 'GET',
  path: '/console/payments/requests/:requestId/reference',
  summary: "Read the finance system's reference for a payment",
  params: payment,
  responses: { 200: referenceAnswerSchema },
});

export const setPaymentReference = defineRoute({
  ...prepare,
  method: 'PUT',
  refusesStale: true,
  path: '/console/payments/requests/:requestId/reference',
  summary: "Set or take away the finance system's reference for a payment",
  params: payment,
  body: referenceInputSchema,
  responses: { 200: referenceAnswerSchema },
});

export const getLedgerLayout = defineRoute({
  ...readPayments,
  method: 'GET',
  path: '/console/payments/ledger-layout',
  summary: 'Read the columns and formats of the ledger export',
  responses: { 200: ledgerLayoutAnswerSchema },
});

export const setLedgerLayout = defineRoute({
  ...prepare,
  method: 'PUT',
  refusesStale: true,
  path: '/console/payments/ledger-layout',
  summary: 'Choose the columns and formats of the ledger export',
  body: ledgerLayoutSchema,
  responses: { 200: ledgerLayoutAnswerSchema },
});

export const exportLedger = defineRoute({
  ...readPayments,
  method: 'GET',
  path: '/console/payments/ledger-export',
  summary: 'Export the payments made, or the commitments due, between two dates as CSV',
  query: ledgerExportQuerySchema,
  responses: { 200: ledgerExportSchema },
});

export const ledgerRoutes = {
  getPayeeReference,
  setPayeeReference,
  getPaymentReference,
  setPaymentReference,
  getLedgerLayout,
  setLedgerLayout,
  exportLedger,
} as const;
