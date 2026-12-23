// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' contribution to the shared warehouse (ADR 0016, ADR 0052): each
// payment asked of it, each payment run, the payments in each run and the
// money owed back, read in the caller's transaction. Bank details, the file a run released, and
// who asked, approved or released stay behind.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { owedKindSchema, shippedOwedKinds } from '../contracts/index.ts';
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
    async finance_owed(tx) {
      const row = await financeDb(tx)
        .selectFrom('finance.owed_settings')
        .select('kinds')
        .executeTakeFirst();
      const kinds = row === undefined ? shippedOwedKinds : owedKindSchema.array().parse(row.kinds);
      const words = new Map(kinds.map((kind) => [kind.key, kind.label]));
      const rows = await financeDb(tx)
        .selectFrom('finance.owed')
        .select((eb) => [
          'id',
          'payer_party_id',
          'kind_key',
          'amount_minor',
          'currency',
          eb.cast<string>('agreed_on', 'text').as('agreed_on'),
          'source_module',
          'source_kind',
          'source_id',
          'status',
          'closed_at',
          'created_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map(({ kind_key: key, ...owed }) => ({
        ...owed,
        kind: words.get(key) ?? key,
        amount_minor: Number(owed.amount_minor),
        closed_at: iso(owed.closed_at),
        created_at: owed.created_at.toISOString(),
      }));
    },
    async finance_owed_due(tx) {
      const rows = await financeDb(tx)
        .selectFrom('finance.owed_due as d')
        .innerJoin('finance.owed_plan as p', 'p.id', 'd.plan_id')
        .innerJoin('finance.owed as o', 'o.id', 'p.owed_id')
        .select((eb) => [
          'd.id',
          'p.owed_id',
          'p.version',
          eb.cast<string>('d.due_on', 'text').as('due_on'),
          'd.amount_minor',
          'o.currency',
        ])
        .orderBy('p.owed_id')
        .orderBy('d.due_on')
        .execute();
      // Only the dates agreed now: the plan with the highest version.
      const latest = new Map<string, number>();
      for (const { owed_id: owedId, version } of rows) {
        latest.set(owedId, Math.max(version, latest.get(owedId) ?? 0));
      }
      return rows
        .filter((row) => latest.get(row.owed_id) === row.version)
        .map((due) => ({
          id: due.id,
          owed_id: due.owed_id,
          due_on: due.due_on,
          amount_minor: Number(due.amount_minor),
          currency: due.currency,
        }));
    },
    async finance_owed_receipt(tx) {
      const rows = await financeDb(tx)
        .selectFrom('finance.owed_receipt as r')
        .innerJoin('finance.owed as o', 'o.id', 'r.owed_id')
        .select((eb) => [
          'r.id',
          'r.owed_id',
          eb.cast<string>('r.received_on', 'text').as('received_on'),
          'r.amount_minor',
          'o.currency',
          'r.created_at',
        ])
        .where('r.status', '=', 'recorded')
        .orderBy('r.created_at')
        .orderBy('r.id')
        .execute();
      return rows.map((row) => ({
        ...row,
        amount_minor: Number(row.amount_minor),
        created_at: row.created_at.toISOString(),
      }));
    },
  },
};
