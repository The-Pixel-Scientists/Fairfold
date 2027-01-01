// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tasks on an application, and the tasks a round makes for itself (issue
// 179, migration 0305), matched with their contracts in
// apps/api/src/modules.ts. A task may be given only to a member who can see
// applications and uses tasks. The audit records a task's id, never its title,
// and what each of a round's own tasks said before and after (#1071).

import type { AuditChanges } from '@pixel-scientists/db';
import type { FieldProblem, Permission } from '@pixel-scientists/domain/platform';
import { tasksMessages } from '@pixel-scientists/domain/tasks';
import type { TaskInput, TaskList } from '@pixel-scientists/domain/tasks';
import { taskInputSchema } from '@pixel-scientists/domain/tasks';

import type {
  GrantsAuditAction,
  TaskTemplates,
  TaskTemplatesInput,
} from '../../contracts/index.ts';
import { taskTemplatesInputSchema } from '../../contracts/index.ts';
import { changedLines } from '../changed-lines.ts';
import { submittedApplication } from '../notes/application.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import { partChanged } from '../programme/changed.ts';
import { readRound } from '../programme/read.ts';
import type { Tx } from '../programme/tables.ts';
import { tasksDb } from './tables.ts';

const READ: Permission = 'grants.applications.read';

export interface TaskContext {
  readonly audit: {
    record(event: {
      readonly action: GrantsAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
  };
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<Permission> };
}

export interface TaskArgs<I> {
  readonly tx: Tx;
  readonly context: TaskContext;
  readonly input: I;
}

type Submission = { params: { submissionId: string } };
type Round = { params: { roundId: string } };

export function taskHandlers(deps: Pick<GrantsDependencies, 'notFound' | 'refuse' | 'tasks'>) {
  function platform() {
    if (deps.tasks === undefined) throw new Error('This server has no task service.');
    return deps.tasks;
  }

  async function application(tx: Tx, submissionId: string) {
    const found = await submittedApplication(tx, submissionId);
    if (found === undefined) throw deps.notFound();
    return found;
  }

  async function list(tx: Tx, applicationId: string): Promise<TaskList> {
    const tasks = platform();
    const ids = (
      await tasksDb(tx)
        .selectFrom('grants.application_task')
        .select('task_id')
        .where('application_id', '=', applicationId)
        .execute()
    ).map((row) => row.task_id);
    const [read, assignable] = await Promise.all([
      tasks.readTasks(tx, ids),
      tasks.assignable(tx, READ),
    ]);
    return { tasks: read, assignable };
  }

  async function listApplicationTasks({ tx, input }: TaskArgs<Submission>): Promise<TaskList> {
    return list(tx, (await application(tx, input.params.submissionId)).id);
  }

  async function addApplicationTask({
    tx,
    context,
    input,
  }: TaskArgs<Submission & { body: TaskInput }>): Promise<TaskList> {
    const tasks = platform();
    if (!context.membership.permissions.has('platform.tasks.use')) {
      throw deps.refuse(409, tasksMessages.notYours);
    }
    const found = await application(tx, input.params.submissionId);
    const { title, detail, assigneeId, dueOn } = taskInputSchema.parse(input.body);
    if (assigneeId !== null) {
      const can = await tasks.assignable(tx, READ);
      if (!can.some((member) => member.membershipId === assigneeId)) {
        throw deps.refuse(400, tasksMessages.assignee, [
          { field: 'assigneeId', message: tasksMessages.assignee },
        ]);
      }
    }
    const taskId = await tasks.addTask(tx, {
      title,
      detail,
      assigneeId,
      dueOn,
      createdBy: context.membership.id,
    });
    await tasksDb(tx)
      .insertInto('grants.application_task')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        task_id: taskId,
        application_id: found.id,
      }))
      .execute();
    await context.audit.record({
      action: 'grants.application.task_added',
      entityId: found.id,
      changes: { 'grants.application_task.task_id': { after: taskId } },
    });
    return list(tx, found.id);
  }

  async function templatesOf(tx: Tx, roundId: string): Promise<TaskTemplates> {
    const db = tasksDb(tx);
    const round = await db
      .selectFrom('grants.round')
      .select('id')
      .where('id', '=', roundId)
      .executeTakeFirst();
    if (round === undefined) throw deps.notFound();
    const [rows, stages, assignable] = await Promise.all([
      db
        .selectFrom('grants.task_template')
        .select([
          'id',
          'trigger',
          'stage_id',
          'title',
          'detail',
          'due_days',
          'assign_to',
          'assignee_id',
        ])
        .where('round_id', '=', roundId)
        .orderBy('position')
        .execute(),
      db
        .selectFrom('grants.stage')
        .select(['id', 'name'])
        .where('round_id', '=', roundId)
        .orderBy('position')
        .execute(),
      platform().assignable(tx, READ),
    ]);
    const names = new Map(assignable.map((member) => [member.membershipId, member]));
    return {
      templates: rows.map((row) => ({
        id: row.id,
        trigger: row.trigger,
        stageId: row.stage_id,
        title: row.title,
        detail: row.detail,
        dueDays: row.due_days,
        assignTo: row.assign_to,
        assignee:
          row.assignee_id === null
            ? null
            : (names.get(row.assignee_id) ?? { membershipId: row.assignee_id, name: null }),
      })),
      stages,
      assignable,
      updatedAt: (await partChanged(tx, 'grants.task_template', roundId))?.toISOString(),
    };
  }

  async function getTaskTemplates({ tx, input }: TaskArgs<Round>): Promise<TaskTemplates> {
    return templatesOf(tx, input.params.roundId);
  }

  /** Replaces the round's whole list: rows with an id change, new rows are added, the rest go. */
  async function setTaskTemplates({
    tx,
    context,
    input,
  }: TaskArgs<Round & { body: TaskTemplatesInput }>): Promise<TaskTemplates> {
    const { roundId } = input.params;
    // Its list changes one save at a time.
    await readRound(tx, roundId, true);
    const before = await templatesOf(tx, roundId);
    const { templates } = taskTemplatesInputSchema.parse(input.body);
    const stages = new Set(before.stages.map((stage) => stage.id));
    const members = new Set(before.assignable.map((member) => member.membershipId));
    const existing = new Set(before.templates.map((template) => template.id));
    const problems = templates.flatMap((template, index): FieldProblem[] => {
      const at = (field: string) => `body.templates.${String(index)}.${field}`;
      if (template.id !== undefined && !existing.has(template.id)) {
        return [{ field: at('id'), message: tasksMessages.templateGone }];
      }
      if (template.stageId !== null && !stages.has(template.stageId)) {
        return [{ field: at('stageId'), message: tasksMessages.stage }];
      }
      if (template.assigneeId !== null && !members.has(template.assigneeId)) {
        return [{ field: at('assigneeId'), message: tasksMessages.assignee }];
      }
      return [];
    });
    if (problems.length > 0) {
      throw deps.refuse(400, problems[0]?.message ?? tasksMessages.templateGone, problems);
    }
    const db = tasksDb(tx);
    const kept = new Set(
      templates.flatMap((template) => (template.id === undefined ? [] : [template.id])),
    );
    const gone = [...existing].filter((id) => !kept.has(id));
    if (gone.length > 0)
      await db.deleteFrom('grants.task_template').where('id', 'in', gone).execute();
    // Positions move out of the way first, so no two rows share one on the way.
    if (kept.size > 0) {
      await db
        .updateTable('grants.task_template')
        .set((eb) => ({ position: eb('position', '+', 500000), updated_by: context.membership.id }))
        .where('id', 'in', [...kept])
        .execute();
    }
    for (const [index, template] of templates.entries()) {
      const values = {
        trigger: template.trigger,
        stage_id: template.stageId,
        title: template.title,
        detail: template.detail,
        due_days: template.dueDays,
        assign_to: template.assignTo,
        assignee_id: template.assigneeId,
        position: index + 1,
        updated_by: context.membership.id,
      };
      if (template.id === undefined) {
        await db
          .insertInto('grants.task_template')
          .values((eb) => ({
            ...values,
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            round_id: roundId,
            created_by: context.membership.id,
          }))
          .execute();
      } else {
        await db
          .updateTable('grants.task_template')
          .set(values)
          .where('id', '=', template.id)
          .execute();
      }
    }
    const after = await templatesOf(tx, roundId);
    const events = changedLines({
      before: before.templates,
      after: after.templates,
      keyOf: (line) => line.id,
      count: 'grants.task_template.position',
      names: { 'grants.task_template.title': (line) => line.title },
      columns: {
        'grants.task_template.detail': (line) => line.detail,
        'grants.task_template.trigger': (line) => line.trigger,
        'grants.task_template.stage_id': (line) => line.stageId,
        'grants.task_template.due_days': (line) => line.dueDays,
        'grants.task_template.assign_to': (line) => line.assignTo,
        'grants.task_template.assignee_id': (line) => line.assignee?.membershipId ?? null,
      },
      // Details can be long, and an event holds only so much.
      size: 4,
    });
    for (const changes of events) {
      await context.audit.record({
        action: 'grants.round.task_templates_changed',
        entityId: roundId,
        changes,
      });
    }
    return after;
  }

  return { listApplicationTasks, addApplicationTask, getTaskTemplates, setTaskTemplates };
}

/** What each of these tasks is about, for the tasks that are on applications. */
export async function applicationTasksAbout(
  tx: Tx,
  taskIds: readonly string[],
): Promise<ReadonlyMap<string, { label: string; path: string }>> {
  if (taskIds.length === 0) return new Map();
  const rows = await tasksDb(tx)
    .selectFrom('grants.application_task as t')
    .innerJoin('grants.application as a', 'a.id', 't.application_id')
    .leftJoin('party.organisation as o', 'o.id', 'a.organisation_id')
    .select(['t.task_id', 't.application_id', 'o.name'])
    .where('t.task_id', 'in', [...taskIds])
    .execute();
  return new Map(
    rows.map((row) => [
      row.task_id,
      { label: row.name ?? 'An application', path: `/submissions/${row.application_id}` },
    ]),
  );
}
