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
  // One payment taken out of a draft run, to wait for another (#731).
  'finance.payment_run.payment_left_out',
  // Payments matched to a line of the bank's export, and a match undone (ADR 0122).
  'finance.bank_line.matched',
  'finance.bank_line.unmatched',
  // A finance system reference set, changed or taken away (migration 0302).
  'finance.reference.changed',
  'finance.ledger_layout.changed',
  // The ledger export made: a read of payees' names, with its counts.
  'finance.ledger.exported',
  // Money owed back (issue 390).
  'finance.owed.created',
  'finance.owed.changed',
  // New dates agreed, with the old ones kept.
  'finance.owed.planned',
  'finance.owed.received',
  'finance.owed.receipt_voided',
  'finance.owed.chased',
  // The worker sent a reminder, or could not.
  'finance.owed.reminder_sent',
  'finance.owed.reminder_not_sent',
  'finance.owed.write_off_requested',
  'finance.owed.write_off_rejected',
  'finance.owed.write_off_withdrawn',
  'finance.owed.written_off',
  'finance.owed.cancelled',
  'finance.owed.reopened',
  'finance.owed_settings.changed',
  // The link to the accounts package (issue 389).
  'finance.accounts_link.created',
  'finance.accounts_link.credentials_changed',
  'finance.accounts_link.signed_in',
  'finance.accounts_link.changed',
  'finance.accounts_link.codes_changed',
  'finance.accounts_link.ended',
  // The package refused the link, or could not be reached, and sending stopped.
  'finance.accounts_link.stopped',
  'finance.accounts_mapping.changed',
  'finance.accounts_record.queued',
  'finance.accounts_record.left_out',
  'finance.accounts_record.put_back',
  'finance.accounts_record.sent',
  'finance.accounts_record.refused',
  // Any of the above for income, or for someone erased since, where the record names nobody.
  'finance.accounts_record.unnamed_changed',
  // The package now says something else about a record it was sent.
  'finance.accounts_record.status_read',
  'finance.accounts_record.put_right',
  // A file made for the package to import (ADR 0088).
  'finance.accounts_file.made',
  'finance.accounts_file.downloaded',
  'finance.accounts_file.imported',
  'finance.accounts_file.not_imported',
  'finance.accounts_file.taken_back',
]);

export type FinanceAuditAction = (typeof financeAuditActions)[number];
