// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on a bid (issue 179, migration 0305): a task's own row is the
// platform's, and finder.bid_task says which bid it is on.

import { finderDb, type Tx } from './context.ts';

export const bidTasks = {
  kind: 'bid',
  permission: 'finder.bids.read',
  column: 'finder.bid_task.bid_id',
  async exists(tx: Tx, bidId: string): Promise<boolean> {
    const row = await finderDb(tx)
      .selectFrom('finder.bid')
      .select('id')
      .where('id', '=', bidId)
      .executeTakeFirst();
    return row !== undefined;
  },
  async taskIds(tx: Tx, bidId: string): Promise<readonly string[]> {
    const rows = await finderDb(tx)
      .selectFrom('finder.bid_task')
      .select('task_id')
      .where('bid_id', '=', bidId)
      .execute();
    return rows.map((row) => row.task_id);
  },
  async link(tx: Tx, bidId: string, taskId: string): Promise<void> {
    await finderDb(tx)
      .insertInto('finder.bid_task')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        task_id: taskId,
        bid_id: bidId,
      }))
      .execute();
  },
  async about(tx: Tx, taskIds: readonly string[]) {
    if (taskIds.length === 0) return new Map<string, { label: string; path: string }>();
    const rows = await finderDb(tx)
      .selectFrom('finder.bid_task as t')
      .innerJoin('finder.bid as b', 'b.id', 't.bid_id')
      .select(['t.task_id', 'b.id', 'b.title'])
      .where('t.task_id', 'in', [...taskIds])
      .execute();
    return new Map(
      rows.map((row) => [row.task_id, { label: row.title, path: `/bid-manager/bids/${row.id}` }]),
    );
  },
} as const;
