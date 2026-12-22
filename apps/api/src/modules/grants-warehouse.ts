// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Grants' contribution to the warehouse, with the day Payments paid each
// instalment sent to it (#272). Grants records the day an instalment was
// paid on the grant itself; an instalment sent to Payments is paid when the
// bank pays it, which only Payments holds. Neither module reads the other's
// tables (ADR 0052), so the platform puts the two together here, in the
// same transaction, before the rows leave: `grants_payment.settled_on` is
// then the day it was paid whichever way, and money paid can be reported
// over time.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';
import { grantsWarehouse } from '@pixel-scientists/grants/server';

import { grantsPayments } from './grants-payments.ts';

type Tx = Parameters<(typeof grantsWarehouse.tables)['grants_payment']>[0];

/** The day Payments paid each sent instalment it has paid, by instalment id. */
type PaidDates = (
  tx: Tx,
  paymentIds: readonly string[],
) => Promise<ReadonlyMap<string, { readonly paidOn: string | null }>>;

/** Grants' contribution with `settled_on` filled in for each instalment sent to Payments. */
export function withPaidDates(
  contribution: WarehouseContribution<'grants', Tx>,
  paidDates: PaidDates,
): WarehouseContribution<'grants', Tx> {
  return {
    ...contribution,
    alsoReads: ['finance'],
    tables: {
      ...contribution.tables,
      async grants_payment(tx, tenant) {
        const rows = await contribution.tables.grants_payment(tx, tenant);
        const sent = rows.filter((row) => row.sent_at !== null).map((row) => row.id);
        if (sent.length === 0) return rows;
        const paid = await paidDates(tx, sent);
        return rows.map((row) =>
          row.sent_at === null ? row : { ...row, settled_on: paid.get(row.id)?.paidOn ?? null },
        );
      },
    },
  };
}

export const grantsWarehouseWithPayments: WarehouseContribution<'grants', Tx> = withPaidDates(
  grantsWarehouse,
  (tx, ids) => grantsPayments.states(tx, ids),
);
