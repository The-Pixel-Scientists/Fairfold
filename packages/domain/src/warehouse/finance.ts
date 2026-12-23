// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Payments module's own warehouse tables (ADR 0016, ADR 0052): each
// payment asked of it, each payment run, the payments in each run, and the
// money owed back with its dates and what came in, so Reporting can show
// money paid beside money committed and money still to come back. Bank details never
// go, nor who asked, approved or released: a payee is their party id, and
// an instalment of an award is its source id, which joins to
// `grants_payment`.

import { column, nullable, type WarehouseTable } from './model.ts';

export const financeTables = {
  finance_payment: {
    module: 'finance',
    rows: 'Each payment asked of Payments, cancelled ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'finance.payment_request.id'),
      payee_party_id: column('uuid', 'finance.payment_request.payee_party_id'),
      // The module and record that asked: grants and an instalment's id.
      source_module: column('text', 'finance.payment_request.source_module'),
      source_kind: column('text', 'finance.payment_request.source_kind'),
      source_id: column('uuid', 'finance.payment_request.source_id'),
      amount_minor: column('bigint', 'finance.payment_request.amount_minor'),
      currency: column('text', 'finance.payment_request.currency'),
      due_on: column('date', 'finance.payment_request.due_on'),
      // requested, paid or cancelled.
      status: column('text', 'finance.payment_request.status'),
      requested_at: column('timestamptz', 'finance.payment_request.requested_at'),
      // The day the bank paid it; null until then.
      paid_on: nullable('date', 'finance.payment_request.paid_on'),
      cancelled_at: nullable('timestamptz', 'finance.payment_request.cancelled_at'),
    },
  },
  finance_payment_run: {
    module: 'finance',
    rows: 'Each payment run, cancelled ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'finance.payment_run.id'),
      status: column('text', 'finance.payment_run.status'),
      created_at: column('timestamptz', 'finance.payment_run.created_at'),
      submitted_at: nullable('timestamptz', 'finance.payment_run.submitted_at'),
      released_at: nullable('timestamptz', 'finance.payment_run.released_at'),
      paid_on: nullable('date', 'finance.payment_run.paid_on'),
      cancelled_at: nullable('timestamptz', 'finance.payment_run.cancelled_at'),
    },
  },
  finance_payment_run_item: {
    module: 'finance',
    rows: 'Each payment in a payment run.',
    key: 'id',
    columns: {
      id: column('uuid', 'finance.payment_run_item.id'),
      run_id: column('uuid', 'finance.payment_run_item.run_id'),
      payment_id: column('uuid', 'finance.payment_run_item.request_id'),
      amount_minor: column('bigint', 'finance.payment_run_item.amount_minor'),
      currency: column('text', 'finance.payment_run_item.currency'),
    },
  },
  finance_owed: {
    module: 'finance',
    rows: 'Each amount owed to the organisation, closed ones included. What came in is `finance_owed_receipt`.',
    key: 'id',
    columns: {
      id: column('uuid', 'finance.owed.id'),
      payer_party_id: column('uuid', 'finance.owed.payer_party_id'),
      // The organisation's own word for the kind of money owed.
      kind: column('text', 'finance.owed.kind_key', 'finance.owed_settings.kinds'),
      amount_minor: column('bigint', 'finance.owed.amount_minor'),
      currency: column('text', 'finance.owed.currency'),
      agreed_on: column('date', 'finance.owed.agreed_on'),
      // The record it came from: grants and an award's id, or null.
      source_module: nullable('text', 'finance.owed.source_module'),
      source_kind: nullable('text', 'finance.owed.source_kind'),
      source_id: nullable('uuid', 'finance.owed.source_id'),
      // open, cancelled or written_off.
      status: column('text', 'finance.owed.status'),
      closed_at: nullable('timestamptz', 'finance.owed.closed_at'),
      created_at: column('timestamptz', 'finance.owed.created_at'),
    },
  },
  finance_owed_due: {
    module: 'finance',
    rows: 'Each date in the dates agreed now for an amount owed.',
    key: 'id',
    columns: {
      id: column('uuid', 'finance.owed_due.id'),
      owed_id: column('uuid', 'finance.owed_plan.owed_id'),
      due_on: column('date', 'finance.owed_due.due_on'),
      amount_minor: column('bigint', 'finance.owed_due.amount_minor'),
      currency: column('text', 'finance.owed.currency'),
    },
  },
  finance_owed_receipt: {
    module: 'finance',
    rows: 'Each amount that came in for money owed, voided ones left out.',
    key: 'id',
    columns: {
      id: column('uuid', 'finance.owed_receipt.id'),
      owed_id: column('uuid', 'finance.owed_receipt.owed_id'),
      received_on: column('date', 'finance.owed_receipt.received_on'),
      amount_minor: column('bigint', 'finance.owed_receipt.amount_minor'),
      currency: column('text', 'finance.owed.currency'),
      created_at: column('timestamptz', 'finance.owed_receipt.created_at'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
