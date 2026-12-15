// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on a payment (issue 179, migration 0305), linked through
// finance.payment_task (ADR 0030). The platform's shared task handlers
// call these in the request's transaction. A payment is named by its
// payee, whose name the platform gives, as it does for the payee list.

import type { Tx } from './context.ts';

type Tables = {
  'finance.payment_task': { tenant_id: string; task_id: string; payment_request_id: string };
  'finance.payment_request': { id: string; payee_party_id: string };
};

/** Payees' names by party id, as the platform reads them. */
type PayeeNames = (tx: Tx, partyIds: readonly string[]) => Promise<ReadonlyMap<string, string>>;

const db = (tx: Tx) => tx.$extendTables<Tables>();

export const paymentTasks = (payeeNames: PayeeNames) =>
  ({
    kind: 'payment',
    permission: 'finance.payments.read',
    column: 'finance.payment_task.payment_request_id',
    async exists(tx: Tx, requestId: string): Promise<boolean> {
      const row = await db(tx)
        .selectFrom('finance.payment_request')
        .select('id')
        .where('id', '=', requestId)
        .executeTakeFirst();
      return row !== undefined;
    },
    async taskIds(tx: Tx, requestId: string): Promise<readonly string[]> {
      const rows = await db(tx)
        .selectFrom('finance.payment_task')
        .select('task_id')
        .where('payment_request_id', '=', requestId)
        .execute();
      return rows.map((row) => row.task_id);
    },
    async link(tx: Tx, requestId: string, taskId: string): Promise<void> {
      await db(tx)
        .insertInto('finance.payment_task')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          task_id: taskId,
          payment_request_id: requestId,
        }))
        .execute();
    },
    async about(tx: Tx, taskIds: readonly string[]) {
      if (taskIds.length === 0) return new Map<string, { label: string; path: string }>();
      const rows = await db(tx)
        .selectFrom('finance.payment_task as t')
        .innerJoin('finance.payment_request as r', 'r.id', 't.payment_request_id')
        .select(['t.task_id', 'r.payee_party_id'])
        .where('t.task_id', 'in', [...taskIds])
        .execute();
      const names = await payeeNames(
        tx,
        rows.map((row) => row.payee_party_id),
      );
      return new Map(
        rows.map((row) => {
          const name = names.get(row.payee_party_id);
          return [
            row.task_id,
            {
              label: name === undefined ? 'A payment' : `A payment to ${name}`,
              path: '/payments',
            },
          ];
        }),
      );
    },
  }) as const;
