// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks a round makes for itself (issue 179): when an application
// enters one of its stages, when its award is released, or when the
// grantee accepts the agreement. Each template's task is due its number of
// days after today (UTC), for the application's owner, a chosen member, or
// nobody yet; a template for a member who has left makes it for nobody.
// Called in the transaction of the change that triggers it, so the tasks
// commit or roll back with it.

import type { AuditChanges } from '@pixel-scientists/db';

import type { GrantsAuditAction, TaskTrigger } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import type { GrantsTasks } from './context.ts';
import { tasksDb } from './tables.ts';
import { funderToday } from '@pixel-scientists/db';
import { addDays, type Permission } from '@pixel-scientists/domain/platform';

export interface Audit {
  record(event: {
    readonly action: GrantsAuditAction;
    readonly entityId: string;
    readonly changes?: AuditChanges;
    /** What personal or free text said before, by field id (ADR 0141). */
    readonly earlier?: Readonly<Record<string, string | null>>;
  }): Promise<void>;
}

interface NewTask {
  readonly title: string;
  readonly detail: string;
  readonly assigneeId: string | null;
  readonly dueOn: string;
}

/** Makes one task nobody typed, on one application. */
async function addTo(
  tx: Tx,
  tasks: GrantsTasks,
  audit: Audit,
  applicationId: string,
  task: NewTask,
): Promise<void> {
  const taskId = await tasks.addTask(tx, { ...task, createdBy: null });
  await tasksDb(tx)
    .insertInto('grants.application_task')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      task_id: taskId,
      application_id: applicationId,
    }))
    .execute();
  await audit.record({
    action: 'grants.application.task_added',
    entityId: applicationId,
    changes: { 'grants.application_task.task_id': { after: taskId } },
  });
}

/**
 * A task due today for the member who set something going, or for the
 * application's owner where they can no longer do it, or for nobody yet.
 * While one with the same title is still open, it does for both.
 */
export async function tellOfTask(
  tx: Tx,
  tasks: GrantsTasks,
  audit: Audit,
  applicationId: string,
  told: { readonly title: string; readonly memberId: string; readonly permission: Permission },
): Promise<void> {
  const db = tasksDb(tx);
  const on = await db
    .selectFrom('grants.application_task')
    .select('task_id')
    .where('application_id', '=', applicationId)
    .execute();
  const held = await tasks.readTasks(
    tx,
    on.map((row) => row.task_id),
  );
  if (held.some((task) => task.automatic && task.status === 'open' && task.title === told.title)) {
    return;
  }
  const owner = await db
    .selectFrom('grants.application_owner')
    .select('membership_id')
    .where('application_id', '=', applicationId)
    .executeTakeFirst();
  const can = new Set(
    (await tasks.assignable(tx, told.permission)).map((member) => member.membershipId),
  );
  const assigneeId = [told.memberId, owner?.membership_id].find((id) => id && can.has(id)) ?? null;
  const dueOn = await funderToday(tx, new Date());
  await addTo(tx, tasks, audit, applicationId, {
    title: told.title,
    detail: '',
    assigneeId,
    dueOn,
  });
}

/** Makes each matching template's task on each of these applications, and links it. */
export async function makeTemplateTasks(
  tx: Tx,
  tasks: GrantsTasks | undefined,
  audit: Audit,
  trigger: TaskTrigger,
  applicationIds: readonly string[],
  stageId: string | null = null,
  now = Date.now(),
): Promise<number> {
  if (tasks === undefined || applicationIds.length === 0) return 0;
  const db = tasksDb(tx);
  const today = await funderToday(tx, new Date(now));
  const applications = await db
    .selectFrom('grants.application')
    .select(['id', 'round_id'])
    .where('id', 'in', [...applicationIds])
    .execute();
  const rounds = [...new Set(applications.map((row) => row.round_id))];
  if (rounds.length === 0) return 0;
  let query = db
    .selectFrom('grants.task_template')
    .select(['round_id', 'title', 'detail', 'due_days', 'assign_to', 'assignee_id'])
    .where('round_id', 'in', rounds)
    .where('trigger', '=', trigger);
  if (stageId !== null) query = query.where('stage_id', '=', stageId);
  const templates = await query.orderBy('position').execute();
  if (templates.length === 0) return 0;
  const owners = new Map(
    (
      await db
        .selectFrom('grants.application_owner')
        .select(['application_id', 'membership_id'])
        .where('application_id', 'in', [...applicationIds])
        .execute()
    ).map((row) => [row.application_id, row.membership_id]),
  );
  const can = new Set(
    (await tasks.assignable(tx, 'grants.applications.read')).map((member) => member.membershipId),
  );
  let made = 0;
  for (const application of applications) {
    for (const template of templates.filter((row) => row.round_id === application.round_id)) {
      const wanted =
        template.assign_to === 'owner'
          ? (owners.get(application.id) ?? null)
          : template.assign_to === 'member'
            ? template.assignee_id
            : null;
      await addTo(tx, tasks, audit, application.id, {
        title: template.title,
        detail: template.detail,
        assigneeId: wanted !== null && can.has(wanted) ? wanted : null,
        // Counted from the funder's own today (#239).
        dueOn: addDays(today, template.due_days),
      });
      made += 1;
    }
  }
  return made;
}
