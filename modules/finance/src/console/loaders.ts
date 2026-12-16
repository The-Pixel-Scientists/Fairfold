// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API and asks of it. Defined once, here, so
// useLoad reads again only when the page asks it to.

import { call } from '@pixel-scientists/domain/api';
import type { rejectionReasons } from '@pixel-scientists/domain/workflow';

import { financeRoutes as routes } from '../contracts/index.ts';
import type {
  BankDetailsInput,
  CloseReason,
  PaymentLedgerQuery,
  LedgerExportQuery,
  LedgerLayout,
  PaymentRunInput,
  ReferenceSubject,
  VerificationMethod,
} from '../contracts/index.ts';

export type RunRejection = (typeof rejectionReasons)[number];

/** The runs, newest first, with the payments waiting for one. */
export async function loadPayments() {
  const [{ runs }, { requests }] = await Promise.all([
    call(routes.listPaymentRuns, {}),
    call(routes.listPaymentRequests, { query: { status: 'waiting' } }),
  ]);
  return { runs, requests };
}

export const loadLedger = (query: PaymentLedgerQuery) => call(routes.listPaymentLedger, { query });

export const loadRun = (runId: string) => call(routes.getPaymentRun, { params: { runId } });
export const loadPayees = () => call(routes.listPayees, {});
export const loadBankDetails = (partyId: string) =>
  call(routes.listBankDetails, { params: { partyId } });

export const makeRun = (body: PaymentRunInput) => call(routes.createPaymentRun, { body });
export const submitRun = (runId: string) => call(routes.submitPaymentRun, { params: { runId } });
export const approveRun = (runId: string) => call(routes.approvePaymentRun, { params: { runId } });
export const rejectRun = (runId: string, reasonCode: RunRejection) =>
  call(routes.rejectPaymentRun, { params: { runId }, body: { reasonCode } });
export const releaseRun = (runId: string) => call(routes.releasePaymentRun, { params: { runId } });
export const markRunPaid = (runId: string, paidOn: string) =>
  call(routes.markPaymentRunPaid, { params: { runId }, body: { paidOn } });
export const cancelRun = (runId: string) => call(routes.cancelPaymentRun, { params: { runId } });
export const cancelRequest = (requestId: string) =>
  call(routes.cancelPaymentRequest, { params: { requestId } });

export const proposeDetails = (partyId: string, body: BankDetailsInput) =>
  call(routes.proposeBankDetails, { params: { partyId }, body });
export const approveDetails = (versionId: string, method: VerificationMethod) =>
  call(routes.approveBankDetails, { params: { versionId }, body: { method } });
export const rejectDetails = (versionId: string, reason: CloseReason) =>
  call(routes.rejectBankDetails, { params: { versionId }, body: { reason } });
export const withdrawDetails = (versionId: string, reason: CloseReason) =>
  call(routes.withdrawBankDetails, { params: { versionId }, body: { reason } });
export const stopDetails = (versionId: string, reason: CloseReason) =>
  call(routes.stopBankDetails, { params: { versionId }, body: { reason } });
export const revealDetails = (versionId: string) =>
  call(routes.revealBankDetails, { params: { versionId } });

export const loadPayeeReference = (partyId: string) =>
  call(routes.getPayeeReference, { params: { partyId } });
export const saveReference = (
  subject: ReferenceSubject,
  subjectId: string,
  reference: string | null,
) =>
  subject === 'payee'
    ? call(routes.setPayeeReference, { params: { partyId: subjectId }, body: { reference } })
    : call(routes.setPaymentReference, { params: { requestId: subjectId }, body: { reference } });
export const loadLedgerLayout = () => call(routes.getLedgerLayout, {});
export const saveLedgerLayout = (body: LedgerLayout) => call(routes.setLedgerLayout, { body });
export const exportTheLedger = (query: LedgerExportQuery) => call(routes.exportLedger, { query });
