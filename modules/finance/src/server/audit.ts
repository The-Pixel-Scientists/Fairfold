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
  'finance.reference.changed': referencePayee,
  'finance.ledger_layout.changed': { none: "The layout of the tenant's export, about no one." },
  'finance.ledger.exported': { none: 'An export lists many payees; its event holds counts alone.' },
};
