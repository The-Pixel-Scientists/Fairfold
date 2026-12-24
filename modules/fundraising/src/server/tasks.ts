// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on an ask (issue 179, migration 0305), linked through
// fundraising.ask_task (ADR 0030). The platform's shared task handlers call
// these in the request's transaction.

import { fundraisingDb, type Tx } from './context.ts';

export const askTasks = {
  kind: 'ask',
  permission: 'fundraising.records.read',
  column: 'fundraising.ask_task.ask_id',
  async exists(tx: Tx, askId: string): Promise<boolean> {
    const row = await fundraisingDb(tx)
      .selectFrom('fundraising.ask')
      .select('id')
      .where('id', '=', askId)
      .executeTakeFirst();
    return row !== undefined;
  },
  async taskIds(tx: Tx, askId: string): Promise<readonly string[]> {
    const rows = await fundraisingDb(tx)
      .selectFrom('fundraising.ask_task')
      .select('task_id')
      .where('ask_id', '=', askId)
      .execute();
    return rows.map((row) => row.task_id);
  },
  async link(tx: Tx, askId: string, taskId: string): Promise<void> {
    await fundraisingDb(tx)
      .insertInto('fundraising.ask_task')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        task_id: taskId,
        ask_id: askId,
      }))
      .execute();
  },
  async about(tx: Tx, taskIds: readonly string[]) {
    if (taskIds.length === 0) return new Map<string, { label: string; path: string }>();
    const rows = await fundraisingDb(tx)
      .selectFrom('fundraising.ask_task as t')
      .innerJoin('fundraising.ask as k', 'k.id', 't.ask_id')
      .select(['t.task_id', 't.ask_id', 'k.name'])
      .where('t.task_id', 'in', [...taskIds])
      .execute();
    return new Map(
      rows.map((row) => [
        row.task_id,
        { label: row.name, path: `/fundraising/asks/${row.ask_id}` },
      ]),
    );
  },
} as const;
