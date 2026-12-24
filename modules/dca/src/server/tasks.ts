// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on a project (issue 179, migration 0305), linked through
// dca.project_task (ADR 0030). The platform's shared task handlers call
// these in the request's transaction.

import { dcaDb, type Tx } from './context.ts';

export const projectTasks = {
  kind: 'project',
  permission: 'dca.records.read',
  column: 'dca.project_task.project_id',
  async exists(tx: Tx, projectId: string): Promise<boolean> {
    const row = await dcaDb(tx)
      .selectFrom('dca.project')
      .select('id')
      .where('id', '=', projectId)
      .executeTakeFirst();
    return row !== undefined;
  },
  async taskIds(tx: Tx, projectId: string): Promise<readonly string[]> {
    const rows = await dcaDb(tx)
      .selectFrom('dca.project_task')
      .select('task_id')
      .where('project_id', '=', projectId)
      .execute();
    return rows.map((row) => row.task_id);
  },
  async link(tx: Tx, projectId: string, taskId: string): Promise<void> {
    await dcaDb(tx)
      .insertInto('dca.project_task')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        task_id: taskId,
        project_id: projectId,
      }))
      .execute();
  },
  async about(tx: Tx, taskIds: readonly string[]) {
    if (taskIds.length === 0) return new Map<string, { label: string; path: string }>();
    const rows = await dcaDb(tx)
      .selectFrom('dca.project_task as t')
      .innerJoin('dca.project as p', 'p.id', 't.project_id')
      .select(['t.task_id', 't.project_id', 'p.name'])
      .where('t.task_id', 'in', [...taskIds])
      .execute();
    return new Map(
      rows.map((row) => [
        row.task_id,
        { label: row.name, path: `/activities/projects/${row.project_id}` },
      ]),
    );
  },
} as const;
