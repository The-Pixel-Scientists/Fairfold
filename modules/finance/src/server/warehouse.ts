// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' contribution to the shared warehouse (ADR 0016, ADR 0052): each
// payment asked of it, each payment run and the payments in each run, read
// in the caller's transaction. Bank details, the file a run released, and
// who asked, approved or released stay behind.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { financeDb, type Tx } from './context.ts';

const iso = (time: Date | null): string | null => (time === null ? null : time.toISOString());

export const financeWarehouse: WarehouseContribution<'finance', Tx> = {
  module: 'finance',
  contractVersion: 1,
  tables: {
    async finance_payment(tx) {
      const rows = await financeDb(tx)
        .selectFrom('finance.payment_request')
        .select((eb) => [
          'id',
          'payee_party_id',
          'source_module',
          'source_kind',
          'source_id',
          'amount_minor',
          'currency',
          eb.cast<string>('due_on', 'text').as('due_on'),
          'status',
          'requested_at',
          eb.cast<string | null>('paid_on', 'text').as('paid_on'),
          'cancelled_at',
        ])
        .orderBy('requested_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        payee_party_id: row.payee_party_id,
        source_module: row.source_module,
        source_kind: row.source_kind,
        source_id: row.source_id,
        amount_minor: Number(row.amount_minor),
        currency: row.currency,
        due_on: row.due_on,
        status: row.status,
        requested_at: row.requested_at.toISOString(),
        paid_on: row.paid_on,
        cancelled_at: iso(row.cancelled_at),
      }));
    },
    async finance_payment_run(tx) {
      const rows = await financeDb(tx)
        .selectFrom('finance.payment_run')
        .select((eb) => [
          'id',
          'status',
          'created_at',
          'submitted_at',
          'released_at',
          eb.cast<string | null>('paid_on', 'text').as('paid_on'),
          'cancelled_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        status: row.status,
        created_at: row.created_at.toISOString(),
        submitted_at: iso(row.submitted_at),
        released_at: iso(row.released_at),
        paid_on: row.paid_on,
        cancelled_at: iso(row.cancelled_at),
      }));
    },
    async finance_payment_run_item(tx) {
      // The amount and currency are the request's, as the run item copies them.
      const rows = await financeDb(tx)
        .selectFrom('finance.payment_run_item as i')
        .innerJoin('finance.payment_request as r', 'r.id', 'i.request_id')
        .select(['i.id', 'i.run_id', 'i.request_id', 'r.amount_minor', 'r.currency'])
        .orderBy('i.run_id')
        .orderBy('i.id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        run_id: row.run_id,
        payment_id: row.request_id,
        amount_minor: Number(row.amount_minor),
        currency: row.currency,
      }));
    },
  },
};
