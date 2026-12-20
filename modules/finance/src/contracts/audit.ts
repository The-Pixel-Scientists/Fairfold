// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' audit action codes (architecture rule 4, ADR 0043). Events hold
// ids, codes, counts and a file's hash: never a sort code, an account number,
// a name or an amount. An event about bank details or a payment request is
// about its payee; a run pays many payees, so its events name none.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const financeAuditActions = defineAuditActions('finance', [
  'finance.bank_details.proposed',
  // An approver's record of how they checked the details with the payee.
  'finance.bank_details.verified',
  'finance.bank_details.approved',
  'finance.bank_details.rejected',
  'finance.bank_details.withdrawn',
  // Approved details stopped before their waiting period ended.
  'finance.bank_details.stopped',
  // The whole sort code and account number shown to a member: a sensitive read.
  'finance.bank_details.viewed',
  'finance.payment_request.created',
  'finance.payment_request.cancelled',
  // A paid payment the bank sent back, and a return recorded in error undone (#285).
  'finance.payment_request.returned',
  'finance.payment_request.return_undone',
  'finance.payment_run.created',
  'finance.payment_run.submitted',
  // The payment file made and downloaded: the event holds its SHA-256.
  'finance.payment_run.released',
  'finance.payment_run.paid',
  'finance.payment_run.cancelled',
  // A finance system reference set, changed or taken away (migration 0302).
  'finance.reference.changed',
  'finance.ledger_layout.changed',
  // The ledger export made: a read of payees' names, with its counts.
  'finance.ledger.exported',
]);

export type FinanceAuditAction = (typeof financeAuditActions)[number];
