// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' routes (ADR 0004): console only, over the whole organisation,
// each under the permission for one duty (ADR 0052). The acting member
// always comes from the session.
//
// - Members who read payees see who can be paid and the last four digits of
//   each account. Members who enter bank details propose a change, and
//   withdraw their own while it waits. Members who approve them record how
//   they checked the details with the payee, approve or reject, and stop
//   approved details, before their first use or after. Seeing a whole
//   account number is a duty of its own.
// - Members who read payments see the requests other tools have made.
//   Members who prepare runs make, send for approval and cancel them.
//   Members who approve runs approve or reject. Members who release runs
//   download the payment file and record that the bank has paid.
//
// Money owed back is in owed-routes.ts and the link to the accounts package
// in accounts-link-routes.ts.
//
// Entering bank details, seeing them whole and releasing a run each need the
// member to have signed in again in the last few minutes, and so does every
// approval.

import { paymentTaskRoutes } from './tasks.ts';
import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  approveBankDetailsSchema,
  bankDetailsInputSchema,
  bankDetailsListSchema,
  bankDetailsRevealSchema,
  bankDetailsVersionSchema,
  closeBankDetailsSchema,
  markPaidSchema,
  payeeListSchema,
  paymentFileSchema,
  paymentLedgerQuerySchema,
  paymentLedgerSchema,
  paymentRequestListSchema,
  paymentRequestQuerySchema,
  paymentRequestSchema,
  paymentReturnSchema,
  paymentRunCreatedSchema,
  paymentRunInputSchema,
  paymentRunListSchema,
  paymentRunQuerySchema,
  paymentRunSchema,
  rejectBankDetailsSchema,
  rejectRunSchema,
  returnInputSchema,
} from './schemas.ts';
import { accountsLinkRoutes } from './accounts-link-routes.ts';
import { bankRoutes } from './bank.ts';
import { ledgerRoutes } from './ledger.ts';
import { owedRoutes } from './owed-routes.ts';

const base = { audience: 'console', module: 'finance', scope: 'tenant' } as const;
const readPayees = { ...base, permission: 'finance.payees.read' } as const;
const propose = { ...base, permission: 'finance.bank_details.propose', stepUp: true } as const;
const approveDetails = {
  ...base,
  permission: 'finance.bank_details.approve',
  stepUp: true,
} as const;
const reveal = { ...base, permission: 'finance.bank_details.reveal', stepUp: true } as const;
const readPayments = { ...base, permission: 'finance.payments.read' } as const;
const prepare = { ...base, permission: 'finance.payment_runs.prepare' } as const;
const approveRun = { ...base, permission: 'finance.payment_runs.approve', stepUp: true } as const;
const release = { ...base, permission: 'finance.payment_runs.release', stepUp: true } as const;

const payee = { params: z.strictObject({ partyId: idSchema }) } as const;
const version = { params: z.strictObject({ versionId: idSchema }) } as const;
const request = { params: z.strictObject({ requestId: idSchema }) } as const;
const run = { params: z.strictObject({ runId: idSchema }) } as const;

export const listPayees = defineRoute({
  ...readPayees,
  method: 'GET',
  path: '/console/payments/payees',
  summary: 'List payees with bank details or payments waiting, by name',
  responses: { 200: payeeListSchema },
});

export const listBankDetails = defineRoute({
  ...readPayees,
  ...payee,
  method: 'GET',
  path: '/console/payments/payees/:partyId/bank-details',
  summary: "Read the versions of a payee's bank details, newest first, without account numbers",
  responses: { 200: bankDetailsListSchema },
});

/** Who changed what about a payee in Payments, and when (#193): its bank details and payments. */
export const getPayeeHistory = defineRoute({
  ...readPayees,
  ...payee,
  method: 'GET',
  path: '/console/payments/payees/:partyId/history',
  summary: "Read the changes to a payee's bank details and payments, newest first",
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const proposeBankDetails = defineRoute({
  ...propose,
  ...payee,
  method: 'POST',
  idempotent: true,
  path: '/console/payments/payees/:partyId/bank-details',
  summary: 'Enter new bank details for a payee and ask for their approval',
  body: bankDetailsInputSchema,
  responses: { 201: bankDetailsVersionSchema },
});

export const getBankDetails = defineRoute({
  ...readPayees,
  ...version,
  method: 'GET',
  path: '/console/payments/bank-details/:versionId',
  summary: 'Read one version of bank details, without its account number',
  responses: { 200: bankDetailsVersionSchema },
});

export const approveBankDetails = defineRoute({
  ...approveDetails,
  ...version,
  method: 'POST',
  path: '/console/payments/bank-details/:versionId/approve',
  summary: 'Record how the details were checked with the payee, and approve them',
  body: approveBankDetailsSchema,
  responses: { 200: bankDetailsVersionSchema },
});

export const rejectBankDetails = defineRoute({
  ...approveDetails,
  ...version,
  method: 'POST',
  path: '/console/payments/bank-details/:versionId/reject',
  summary: 'Reject bank details that wait for approval',
  body: rejectBankDetailsSchema,
  responses: { 200: bankDetailsVersionSchema },
});

export const withdrawBankDetails = defineRoute({
  ...propose,
  ...version,
  method: 'POST',
  path: '/console/payments/bank-details/:versionId/withdraw',
  summary: 'Withdraw bank details you entered, while they wait for approval',
  body: closeBankDetailsSchema,
  responses: { 200: bankDetailsVersionSchema },
});

export const stopBankDetails = defineRoute({
  ...approveDetails,
  ...version,
  method: 'POST',
  path: '/console/payments/bank-details/:versionId/stop',
  summary: 'Stop approved bank details, before their first use or after',
  body: closeBankDetailsSchema,
  responses: { 200: bankDetailsVersionSchema },
});

export const revealBankDetails = defineRoute({
  ...reveal,
  ...version,
  method: 'POST',
  path: '/console/payments/bank-details/:versionId/reveal',
  summary: 'Show the whole sort code and account number, and record that they were seen',
  responses: { 200: bankDetailsRevealSchema },
});

export const listPaymentRequests = defineRoute({
  ...readPayments,
  method: 'GET',
  path: '/console/payments/requests',
  summary: 'List payment requests, soonest due first',
  query: paymentRequestQuerySchema,
  responses: { 200: paymentRequestListSchema },
});

export const listPaymentLedger = defineRoute({
  ...readPayments,
  method: 'GET',
  path: '/console/payments/ledger',
  summary: 'List the payments made between two dates, newest first, with totals by month',
  query: paymentLedgerQuerySchema,
  responses: { 200: paymentLedgerSchema },
});

export const cancelPaymentRequest = defineRoute({
  ...prepare,
  ...request,
  method: 'POST',
  path: '/console/payments/requests/:requestId/cancel',
  summary: 'Cancel a payment request that is waiting and in no run',
  responses: { 200: paymentRequestSchema },
});

/**
 * A paid payment the bank sent back (#285): it is asked for again in the
 * same step, so the next run can take it once the payee's details are right.
 */
export const returnPaymentRequest = defineRoute({
  ...release,
  ...request,
  method: 'POST',
  path: '/console/payments/requests/:requestId/return',
  summary: 'Record that the bank sent a paid payment back, and ask for it to be paid again',
  body: returnInputSchema,
  responses: { 200: paymentReturnSchema },
});

/** A return recorded in error, undone while the payment made again still waits. */
export const undoPaymentReturn = defineRoute({
  ...release,
  ...request,
  method: 'POST',
  path: '/console/payments/requests/:requestId/return/undo',
  summary: 'Undo a return recorded in error, while the payment made again is in no run',
  responses: { 200: paymentRequestSchema },
});

export const listPaymentRuns = defineRoute({
  ...readPayments,
  method: 'GET',
  path: '/console/payments/runs',
  summary: 'List payment runs, newest first, a page at a time',
  query: paymentRunQuerySchema,
  responses: { 200: paymentRunListSchema },
});

export const getPaymentRun = defineRoute({
  ...readPayments,
  ...run,
  method: 'GET',
  path: '/console/payments/runs/:runId',
  summary: 'Read a payment run with its payments and where its approval stands',
  responses: { 200: paymentRunSchema },
});

/** Who made, approved, released and paid a run, and when (#193). */
export const getPaymentRunHistory = defineRoute({
  ...readPayments,
  ...run,
  method: 'GET',
  path: '/console/payments/runs/:runId/history',
  summary: 'Read the changes to a payment run, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const createPaymentRun = defineRoute({
  ...prepare,
  method: 'POST',
  idempotent: true,
  path: '/console/payments/runs',
  summary: 'Make a draft payment run from waiting payments whose payees can be paid now',
  body: paymentRunInputSchema,
  responses: { 201: paymentRunCreatedSchema },
});

export const submitPaymentRun = defineRoute({
  ...prepare,
  ...run,
  method: 'POST',
  path: '/console/payments/runs/:runId/submit',
  summary: 'Send a draft payment run for approval',
  responses: { 200: paymentRunSchema },
});

export const approvePaymentRun = defineRoute({
  ...approveRun,
  ...run,
  method: 'POST',
  path: '/console/payments/runs/:runId/approve',
  summary: 'Approve a payment run',
  responses: { 200: paymentRunSchema },
});

export const rejectPaymentRun = defineRoute({
  ...approveRun,
  ...run,
  method: 'POST',
  path: '/console/payments/runs/:runId/reject',
  summary: 'Reject a payment run, which cancels it and frees its payments',
  body: rejectRunSchema,
  responses: { 200: paymentRunSchema },
});

export const releasePaymentRun = defineRoute({
  ...release,
  ...run,
  method: 'POST',
  path: '/console/payments/runs/:runId/release',
  summary: 'Make the payment file of an approved run for download',
  responses: { 200: paymentFileSchema },
});

export const markPaymentRunPaid = defineRoute({
  ...release,
  ...run,
  method: 'POST',
  path: '/console/payments/runs/:runId/paid',
  summary: 'Record the date the bank made the payments of a released run',
  body: markPaidSchema,
  responses: { 200: paymentRunSchema },
});

export const cancelPaymentRun = defineRoute({
  ...prepare,
  ...run,
  method: 'POST',
  path: '/console/payments/runs/:runId/cancel',
  summary: 'Cancel a payment run that is not yet paid, which frees its payments',
  responses: { 200: paymentRunSchema },
});

/** One payment out of a draft run (#731): it waits again, and the rest of the run goes on. */
export const leaveOutOfPaymentRun = defineRoute({
  ...prepare,
  method: 'POST',
  path: '/console/payments/runs/:runId/payments/:requestId/leave-out',
  summary: 'Take one payment out of a draft payment run, which frees it for another run',
  params: z.strictObject({ runId: idSchema, requestId: idSchema }),
  responses: { 200: paymentRunSchema },
});

export const financeRoutes = {
  listPayees,
  listBankDetails,
  getPayeeHistory,
  proposeBankDetails,
  getBankDetails,
  approveBankDetails,
  rejectBankDetails,
  withdrawBankDetails,
  stopBankDetails,
  revealBankDetails,
  listPaymentRequests,
  listPaymentLedger,
  cancelPaymentRequest,
  returnPaymentRequest,
  undoPaymentReturn,
  listPaymentRuns,
  getPaymentRun,
  getPaymentRunHistory,
  createPaymentRun,
  submitPaymentRun,
  approvePaymentRun,
  rejectPaymentRun,
  releasePaymentRun,
  markPaymentRunPaid,
  cancelPaymentRun,
  leaveOutOfPaymentRun,
  ...bankRoutes,
  ...ledgerRoutes,
  ...paymentTaskRoutes,
  ...owedRoutes,
  ...accountsLinkRoutes,
} as const;
