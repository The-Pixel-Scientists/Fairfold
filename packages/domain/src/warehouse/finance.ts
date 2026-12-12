// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Payments module's own warehouse tables (ADR 0016, ADR 0052): each
// payment asked of it, each payment run, and the payments in each run, so
// Reporting can show money paid beside money committed. Bank details never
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
} as const satisfies Record<string, WarehouseTable>;
