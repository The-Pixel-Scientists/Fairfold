// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the finance schema (migrations 0143 and 0144, ADR
// 0041, ADR 0043, ADR 0052). A payee's account name, sort code, account
// number, roll number and the name Confirmation of Payee returned are
// personal, for organisations too, since many payees are sole traders or
// individuals and the same columns serve them all. They are held sealed by
// the server. The last four digits and the fingerprint (an HMAC) are
// personal as well: neither can be turned back into the account, but both
// are about it. Everything else is ids, codes, amounts, dates and times,
// which are internal. No column holds free text.
//
// Every row is kept for the tenant's lifetime until the retention functions
// for ADR 0043's table arrive: payments and the versions they paid for at
// least 7 years from the payment date, a version no payment used for 12
// months after it closed or was replaced. A rejected or withdrawn version's
// details can be deleted now, which keeps the row with its ids and codes.

import type {
  ClassificationRegistry,
  FieldClassification,
  ProcessingEntry,
  ProcessingRegistry,
  SubjectPathRegistry,
} from '../classification.ts';

const internal: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'tenant_lifetime' },
};
const personal: FieldClassification = { ...internal, sensitivity: 'personal' };

const key = { tenant_id: internal, id: internal } as const;
const link = {
  ...key,
  approval_request_id: internal,
  definition_key: internal,
  step_id: internal,
} as const;
const money = { amount_minor: internal, currency: internal } as const;

export const finance = {
  'finance.bank_account_version': {
    ...key,
    payee_party_id: internal,
    kind: internal,
    country: internal,
    bic: internal,
    bank_code: personal,
    account_name: personal,
    sort_code: personal,
    account_number: personal,
    roll_number: personal,
    key_version: internal,
    account_last4: personal,
    fingerprint: personal,
    cop_result: internal,
    cop_name: personal,
    status: internal,
    proposed_by: internal,
    proposed_at: internal,
    approved_at: internal,
    active_from: internal,
    closed_by: internal,
    closed_at: internal,
    close_reason: internal,
    details_deleted_at: internal,
  },
  'finance.bank_account_version_approval': { ...link, version_id: internal },
  'finance.bank_account_verification': {
    ...key,
    version_id: internal,
    verified_by: internal,
    method: internal,
    result_seen: internal,
    verified_at: internal,
  },
  'finance.payment_request': {
    ...key,
    payee_party_id: internal,
    ...money,
    due_on: internal,
    source_module: internal,
    source_kind: internal,
    source_id: internal,
    status: internal,
    requested_by: internal,
    requested_at: internal,
    paid_on: internal,
    cancelled_by: internal,
    cancelled_at: internal,
    // The base currency, the rate used and the amount in it, fixed when asked for (#144).
    base_currency: internal,
    rate: internal,
    base_amount_minor: internal,
    // A payment the bank sent back, and the request that pays it again (issue 285).
    // The note is staff's own words about the return, never bank details.
    returned_on: internal,
    returned_reason: internal,
    returned_note: internal,
    returned_by: internal,
    returned_at: internal,
    again_of: internal,
  },
  'finance.payment_run': {
    ...key,
    status: internal,
    created_by: internal,
    created_at: internal,
    submitted_at: internal,
    released_by: internal,
    released_at: internal,
    release_count: internal,
    file_sha256: internal,
    paid_on: internal,
    paid_by: internal,
    paid_at: internal,
    cancelled_by: internal,
    cancelled_at: internal,
    // A run pays one currency (#144).
    currency: internal,
  },
  'finance.payment_run_item': {
    ...key,
    run_id: internal,
    request_id: internal,
    bank_account_version_id: internal,
    payee_party_id: internal,
    ...money,
    new_account: internal,
  },
  'finance.payment_run_approval': { ...link, payment_run_id: internal },
  // Migration 0302: codes the funder's finance system uses, and the export's layout.
  'finance.payment_task': {
    tenant_id: internal,
    id: internal,
    task_id: internal,
    payment_request_id: internal,
  },
  'finance.reference': {
    ...key,
    payee_party_id: internal,
    payment_request_id: internal,
    reference: internal,
    created_at: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'finance.ledger_layout': {
    ...key,
    columns: internal,
    date_format: internal,
    amount_format: internal,
    header: internal,
    updated_at: internal,
    updated_by: internal,
  },
} as const satisfies ClassificationRegistry;

/** A payee is a party; a run is about no one person, and its items name their payees. */
export const financeSubjects: SubjectPathRegistry = {
  'finance.bank_account_version': { kind: 'party', column: 'payee_party_id' },
  'finance.bank_account_version_approval': {
    kind: 'join',
    column: 'version_id',
    table: 'finance.bank_account_version',
  },
  'finance.bank_account_verification': {
    kind: 'join',
    column: 'version_id',
    table: 'finance.bank_account_version',
  },
  'finance.payment_request': { kind: 'party', column: 'payee_party_id' },
  'finance.payment_run': {
    kind: 'none',
    reason: 'A run holds statuses, dates and a file hash; its items name the payees.',
  },
  'finance.payment_run_item': { kind: 'party', column: 'payee_party_id' },
  'finance.payment_run_approval': {
    kind: 'none',
    reason: 'A link between a run and its approval request, with ids alone.',
  },
  'finance.reference': { kind: 'party', column: 'payee_party_id' },
  'finance.payment_task': {
    kind: 'join',
    column: 'payment_request_id',
    table: 'finance.payment_request',
  },
  'finance.ledger_layout': {
    kind: 'none',
    reason: "The columns of the tenant's ledger export, about no one.",
  },
};

const stored = ['hosting', 'backup'] as const;

/** Paying an award is the contract with the grantee. Each basis is a proposal for the solicitor. */
const payments = (
  dataSubjects: ProcessingEntry['dataSubjects'],
  dataCategories: ProcessingEntry['dataCategories'],
): ProcessingEntry => ({
  purpose: 'payments',
  legalBasis: 'contract',
  processors: stored,
  dataSubjects,
  dataCategories,
});

export const financeProcessing: ProcessingRegistry<typeof finance> = {
  'finance.bank_account_version': payments(['applicant'], ['identity', 'financial']),
  'finance.bank_account_version_approval': payments(['applicant'], []),
  'finance.bank_account_verification': payments(['applicant'], []),
  'finance.payment_request': payments(['applicant'], ['financial']),
  'finance.payment_run': payments([], []),
  'finance.payment_run_item': payments(['applicant'], ['financial']),
  'finance.payment_run_approval': payments([], []),
  'finance.reference': payments(['applicant'], []),
  'finance.payment_task': payments(['applicant'], []),
  'finance.ledger_layout': payments([], []),
};
