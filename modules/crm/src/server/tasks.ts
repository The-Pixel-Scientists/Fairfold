// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on an organisation (issue 179, migration 0305), linked through
// crm.organisation_task (ADR 0030). The platform's shared task handlers
// call these in the request's transaction; a merge moves the links with
// the organisation (./repoint.ts).

import { organisationNames } from '@pixel-scientists/party/server';

import type { Tx } from './context.ts';

type Tables = {
  'crm.organisation_task': { tenant_id: string; task_id: string; organisation_id: string };
};

const db = (tx: Tx) => tx.$extendTables<Tables>();

export const organisationTasks = {
  kind: 'organisation',
  permission: 'crm.records.read',
  column: 'crm.organisation_task.organisation_id',
  async exists(tx: Tx, organisationId: string): Promise<boolean> {
    return (await organisationNames(tx, [organisationId])).has(organisationId);
  },
  async taskIds(tx: Tx, organisationId: string): Promise<readonly string[]> {
    const rows = await db(tx)
      .selectFrom('crm.organisation_task')
      .select('task_id')
      .where('organisation_id', '=', organisationId)
      .execute();
    return rows.map((row) => row.task_id);
  },
  async link(tx: Tx, organisationId: string, taskId: string): Promise<void> {
    await db(tx)
      .insertInto('crm.organisation_task')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        task_id: taskId,
        organisation_id: organisationId,
      }))
      .execute();
  },
  async about(tx: Tx, taskIds: readonly string[]) {
    if (taskIds.length === 0) return new Map<string, { label: string; path: string }>();
    const rows = await db(tx)
      .selectFrom('crm.organisation_task')
      .select(['task_id', 'organisation_id'])
      .where('task_id', 'in', [...taskIds])
      .execute();
    const names = await organisationNames(
      tx,
      rows.map((row) => row.organisation_id),
    );
    return new Map(
      rows.map((row) => [
        row.task_id,
        {
          label: names.get(row.organisation_id) ?? 'An organisation',
          path: `/crm/organisations/${row.organisation_id}`,
        },
      ]),
    );
  },
} as const;
