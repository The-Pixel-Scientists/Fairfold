// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on a board meeting (issue 179, migration 0305), and on a risk or
// an incident (migration 0405), each linked through a join table (ADR 0030). The platform's shared task handlers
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

type RegisterTables = {
  'governance.risk_task': { tenant_id: string; task_id: string; risk_id: string };
  'governance.risk': { id: string; title: string };
  'governance.incident_task': { tenant_id: string; task_id: string; incident_id: string };
  'governance.incident': { id: string; title: string };
};

const registers = (tx: Tx) => tx.$extendTables<RegisterTables>();

/** The actions on a risk. */
export const riskTasks = {
  kind: 'risk',
  permission: 'governance.records.read',
  column: 'governance.risk_task.risk_id',
  async exists(tx: Tx, riskId: string): Promise<boolean> {
    const row = await registers(tx)
      .selectFrom('governance.risk')
      .select('id')
      .where('id', '=', riskId)
      .executeTakeFirst();
    return row !== undefined;
  },
  async taskIds(tx: Tx, riskId: string): Promise<readonly string[]> {
    const rows = await registers(tx)
      .selectFrom('governance.risk_task')
      .select('task_id')
      .where('risk_id', '=', riskId)
      .execute();
    return rows.map((row) => row.task_id);
  },
  async link(tx: Tx, riskId: string, taskId: string): Promise<void> {
    await registers(tx)
      .insertInto('governance.risk_task')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        task_id: taskId,
        risk_id: riskId,
      }))
      .execute();
  },
  async about(tx: Tx, taskIds: readonly string[]) {
    if (taskIds.length === 0) return new Map<string, { label: string; path: string }>();
    const rows = await registers(tx)
      .selectFrom('governance.risk_task as t')
      .innerJoin('governance.risk as r', 'r.id', 't.risk_id')
      .select(['t.task_id', 't.risk_id', 'r.title'])
      .where('t.task_id', 'in', [...taskIds])
      .execute();
    return new Map(
      rows.map((row) => [
        row.task_id,
        { label: row.title, path: `/governance/risks/${row.risk_id}` },
      ]),
    );
  },
} as const;

/**
 * The actions on an incident. Someone given one may not be able to read the
 * incident, so their own list says only that it is about one.
 */
export const incidentTasks = {
  kind: 'incident',
  permission: 'governance.incidents.read',
  column: 'governance.incident_task.incident_id',
  async exists(tx: Tx, incidentId: string): Promise<boolean> {
    const row = await registers(tx)
      .selectFrom('governance.incident')
      .select('id')
      .where('id', '=', incidentId)
      .executeTakeFirst();
    return row !== undefined;
  },
  async taskIds(tx: Tx, incidentId: string): Promise<readonly string[]> {
    const rows = await registers(tx)
      .selectFrom('governance.incident_task')
      .select('task_id')
      .where('incident_id', '=', incidentId)
      .execute();
    return rows.map((row) => row.task_id);
  },
  async link(tx: Tx, incidentId: string, taskId: string): Promise<void> {
    await registers(tx)
      .insertInto('governance.incident_task')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        task_id: taskId,
        incident_id: incidentId,
      }))
      .execute();
  },
  async about(tx: Tx, taskIds: readonly string[]) {
    if (taskIds.length === 0) return new Map<string, { label: string; path: string }>();
    const rows = await registers(tx)
      .selectFrom('governance.incident_task')
      .select(['task_id', 'incident_id'])
      .where('task_id', 'in', [...taskIds])
      .execute();
    return new Map(
      rows.map((row) => [
        row.task_id,
        { label: 'An incident', path: `/governance/incidents/${row.incident_id}` },
      ]),
    );
  },
} as const;
