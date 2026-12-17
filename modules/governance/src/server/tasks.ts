// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on a board meeting (issue 179, migration 0305), linked through
// governance.meeting_task (ADR 0030). The platform's shared task handlers
// call these in the request's transaction.

import type { Tx } from './context.ts';

type Tables = {
  'governance.meeting_task': { tenant_id: string; task_id: string; meeting_id: string };
  'governance.meeting': { id: string; title: string };
};

const db = (tx: Tx) => tx.$extendTables<Tables>();

export const meetingTasks = {
  kind: 'meeting',
  permission: 'governance.records.read',
  column: 'governance.meeting_task.meeting_id',
  async exists(tx: Tx, meetingId: string): Promise<boolean> {
    const row = await db(tx)
      .selectFrom('governance.meeting')
      .select('id')
      .where('id', '=', meetingId)
      .executeTakeFirst();
    return row !== undefined;
  },
  async taskIds(tx: Tx, meetingId: string): Promise<readonly string[]> {
    const rows = await db(tx)
      .selectFrom('governance.meeting_task')
      .select('task_id')
      .where('meeting_id', '=', meetingId)
      .execute();
    return rows.map((row) => row.task_id);
  },
  async link(tx: Tx, meetingId: string, taskId: string): Promise<void> {
    await db(tx)
      .insertInto('governance.meeting_task')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        task_id: taskId,
        meeting_id: meetingId,
      }))
      .execute();
  },
  async about(tx: Tx, taskIds: readonly string[]) {
    if (taskIds.length === 0) return new Map<string, { label: string; path: string }>();
    const rows = await db(tx)
      .selectFrom('governance.meeting_task as t')
      .innerJoin('governance.meeting as m', 'm.id', 't.meeting_id')
      .select(['t.task_id', 't.meeting_id', 'm.title'])
      .where('t.task_id', 'in', [...taskIds])
      .execute();
    return new Map(
      rows.map((row) => [
        row.task_id,
        { label: row.title, path: `/governance/meetings/${row.meeting_id}` },
      ]),
    );
  },
} as const;
