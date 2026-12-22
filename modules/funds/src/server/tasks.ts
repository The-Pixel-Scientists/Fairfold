// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on a fund (issue 179, migration 0305), linked through
// funds.fund_task (ADR 0030). The platform's shared task handlers call
// these in the request's transaction.

import { fundsDb, type Tx } from './context.ts';

export const fundTasks = {
  kind: 'fund',
  permission: 'funds.records.read',
  column: 'funds.fund_task.fund_id',
  async exists(tx: Tx, fundId: string): Promise<boolean> {
    const row = await fundsDb(tx)
      .selectFrom('funds.fund')
      .select('id')
      .where('id', '=', fundId)
      .executeTakeFirst();
    return row !== undefined;
  },
  async taskIds(tx: Tx, fundId: string): Promise<readonly string[]> {
    const rows = await fundsDb(tx)
      .selectFrom('funds.fund_task')
      .select('task_id')
      .where('fund_id', '=', fundId)
      .execute();
    return rows.map((row) => row.task_id);
  },
  async link(tx: Tx, fundId: string, taskId: string): Promise<void> {
    await fundsDb(tx)
      .insertInto('funds.fund_task')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        task_id: taskId,
        fund_id: fundId,
      }))
      .execute();
  },
  async about(tx: Tx, taskIds: readonly string[]) {
    if (taskIds.length === 0) return new Map<string, { label: string; path: string }>();
    const rows = await fundsDb(tx)
      .selectFrom('funds.fund_task as t')
      .innerJoin('funds.fund as f', 'f.id', 't.fund_id')
      .select(['t.task_id', 't.fund_id', 'f.name'])
      .where('t.task_id', 'in', [...taskIds])
      .execute();
    return new Map(
      rows.map((row) => [row.task_id, { label: row.name, path: `/funds/${row.fund_id}` }]),
    );
  },
} as const;
