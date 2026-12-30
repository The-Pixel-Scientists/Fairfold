// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party Payments' audit events are about (ADR 0027). Bank details and a
// payment request are about their payee, read from the row the event names.
// A run pays many payees, so its events are about none: each payment in it
// has its own request, whose events name the payee.

import type { FinanceAuditAction } from '../contracts/index.ts';
import { financeDb, type Tx } from './context.ts';

type SubjectRule =
  | { readonly subject: (tx: Tx, event: { readonly entityId: string }) => Promise<string | null> }
  | { readonly none: string };

const versionPayee: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await financeDb(tx)
        .selectFrom('finance.bank_account_version')
        .select('payee_party_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.payee_party_id ?? null,
};

const requestPayee: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await financeDb(tx)
        .selectFrom('finance.payment_request')
        .select('payee_party_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.payee_party_id ?? null,
};

/** A reference's payee: its own, or its payment's. */
const referencePayee: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await financeDb(tx)
        .selectFrom('finance.reference as f')
        .leftJoin('finance.payment_request as r', 'r.id', 'f.payment_request_id')
        .select((eb) => eb.fn.coalesce('f.payee_party_id', 'r.payee_party_id').as('payee'))
        .where('f.id', '=', entityId)
        .executeTakeFirst()
    )?.payee ?? null,
};

const owedPayer: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await financeDb(tx)
        .selectFrom('finance.owed')
        .select('payer_party_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.payer_party_id ?? null,
};

/** The party a record sent to the accounts package names, where it names one. */
const recordParty: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await financeDb(tx)
        .selectFrom('finance.accounts_record')
        .select('party_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.party_id ?? null,
};

const unnamedRecord: SubjectRule = {
  none: 'The record names nobody: it is income, or the person it was for has been erased.',
};

type RecordAction = Extract<FinanceAuditAction, `finance.accounts_record.${string}`>;

/** The action to record against an accounts record: its own, unless the record names nobody. */
export const accountsRecordAction = (action: RecordAction, partyId: string | null): RecordAction =>
  partyId === null ? 'finance.accounts_record.unnamed_changed' : action;

const link: SubjectRule = { none: "The tenant's link to its accounts package, about no one." };

const accountsFile: SubjectRule = {
  none: 'A file is about many payees; the event of each record in it names its own.',
};

const bankLine: SubjectRule = {
  none: 'A bank line can pay a whole run; each of its payments names its own payee.',
};
const run: SubjectRule = { none: 'A payment run pays many payees; each request names its own.' };

export const financeSubjectRules: Readonly<Record<FinanceAuditAction, SubjectRule>> = {
  'finance.bank_details.proposed': versionPayee,
  'finance.bank_details.verified': versionPayee,
  'finance.bank_details.approved': versionPayee,
  'finance.bank_details.rejected': versionPayee,
  'finance.bank_details.withdrawn': versionPayee,
  'finance.bank_details.stopped': versionPayee,
  'finance.bank_details.viewed': versionPayee,
  'finance.payment_request.created': requestPayee,
  'finance.payment_request.cancelled': requestPayee,
  'finance.payment_request.returned': requestPayee,
  'finance.payment_request.return_undone': requestPayee,
  'finance.payment_run.created': run,
  'finance.payment_run.submitted': run,
  'finance.payment_run.released': run,
  'finance.payment_run.paid': run,
  'finance.payment_run.cancelled': run,
  'finance.payment_run.payment_left_out': run,
  'finance.bank_line.matched': bankLine,
  'finance.bank_line.unmatched': bankLine,
  'finance.reference.changed': referencePayee,
  'finance.ledger_layout.changed': { none: "The layout of the tenant's export, about no one." },
  'finance.ledger.exported': { none: 'An export lists many payees; its event holds counts alone.' },
  'finance.owed.created': owedPayer,
  'finance.owed.changed': owedPayer,
  'finance.owed.planned': owedPayer,
  'finance.owed.received': owedPayer,
  'finance.owed.receipt_voided': owedPayer,
  'finance.owed.chased': owedPayer,
  'finance.owed.reminder_sent': owedPayer,
  'finance.owed.reminder_not_sent': owedPayer,
  'finance.owed.write_off_requested': owedPayer,
  'finance.owed.write_off_rejected': owedPayer,
  'finance.owed.write_off_withdrawn': owedPayer,
  'finance.owed.written_off': owedPayer,
  'finance.owed.cancelled': owedPayer,
  'finance.owed.reopened': owedPayer,
  'finance.owed_settings.changed': { none: "The tenant's own kinds and wording, about no one." },
  'finance.accounts_link.created': link,
  'finance.accounts_link.credentials_changed': link,
  'finance.accounts_link.signed_in': link,
  'finance.accounts_link.changed': link,
  'finance.accounts_link.codes_changed': link,
  'finance.accounts_link.ended': link,
  'finance.accounts_link.stopped': link,
  'finance.accounts_mapping.changed': link,
  'finance.accounts_record.queued': recordParty,
  'finance.accounts_record.left_out': recordParty,
  'finance.accounts_record.put_back': recordParty,
  'finance.accounts_record.sent': recordParty,
  'finance.accounts_record.refused': recordParty,
  'finance.accounts_record.unnamed_changed': unnamedRecord,
  'finance.accounts_record.status_read': recordParty,
  'finance.accounts_record.put_right': recordParty,
  'finance.accounts_file.made': accountsFile,
  'finance.accounts_file.downloaded': accountsFile,
  'finance.accounts_file.imported': accountsFile,
  'finance.accounts_file.not_imported': accountsFile,
  'finance.accounts_file.taken_back': accountsFile,
};
