// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tasks on any record (issue 179, migration 0305): the platform's task
// service, which each tool links to its own records through its own join
// table (ADR 0030), and the platform's own routes, which list the caller's
// open tasks across every tool and change one task.
//
// The platform knows what a task is about only through the owners each
// tool registers: given task ids, an owner answers which are on its
// records, with the record's name and console path, and the permission that
// reads them. A member changes a task they made, one given to them, or one
// on a record they can read. Titles and detail never reach an audit
// value: what one said before is kept beside the event (ADR 0141).

import type { MemberName } from '@pixel-scientists/domain/notes';
import { moduleOn, type ModuleId, type Permission } from '@pixel-scientists/domain/platform';
import {
  changeTask,
  getMyTasks,
  taskChangeSchema,
  taskInputSchema,
  tasksMessages,
} from '@pixel-scientists/domain/tasks';
import type {
  MyTasks,
  Task,
  TaskAbout,
  TaskChange,
  TaskList,
  TaskStatus,
} from '@pixel-scientists/domain/tasks';
import type { RouteContract } from '@pixel-scientists/domain/api';
import { overdueDays } from '@pixel-scientists/domain/tasks';

import type { TenantTransaction } from '../../database.ts';
import { memberNames } from '../members/names.ts';
import { ApiError } from '../../problems.ts';
import { route, type Handler, type Route } from '../../routes/register.ts';
import { changeOf } from '../../routes/stale.ts';
import { membersWith } from '../members.ts';

type Tx = TenantTransaction;

type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type TaskTables = {
  'app.task': {
    tenant_id: string;
    id: Generated<string>;
    title: string;
    detail: Generated<string>;
    status: Generated<TaskStatus>;
    assignee_id: string | null;
    due_on: string | null;
    automatic: Generated<boolean>;
    done_at: Date | null;
    done_by: string | null;
    created_at: Generated<Date>;
    created_by: string | null;
    updated_by: string | null;
    updated_at: Generated<Date>;
  };
  'app.membership': { id: string; user_id: string };
  'app.tenant_module': { module: string; enabled: boolean };
};

const tasksDb = (tx: Tx) => tx.$extendTables<TaskTables>();

/** Today as an ISO date in UTC. */
export const todayUtc = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/** What a tool answers about the tasks on its records. */
export interface TaskOwner {
  /** What kind of record, as a stable key the console words, such as `application`. */
  readonly kind: string;
  /** The permission that reads the records, and so their tasks. */
  readonly permission: Permission;
  /** Which of these tasks are on the tool's records, with each record's name and path. */
  about(
    tx: Tx,
    taskIds: readonly string[],
  ): Promise<ReadonlyMap<string, { readonly label: string; readonly path: string }>>;
}

async function namesOf(tx: Tx, membershipIds: readonly string[]) {
  const names = await memberNames(tx, membershipIds);
  return new Map<string, MemberName>(
    [...names].map(([membershipId, name]) => [membershipId, { membershipId, name }]),
  );
}

/** The active members who hold both `permission` and the use of tasks: whom a task on such a record may be given to. */
async function assignable(tx: Tx, permission: Permission): Promise<MemberName[]> {
  const [readers, users] = await Promise.all([
    membersWith(tx, permission),
    membersWith(tx, 'platform.tasks.use'),
  ]);
  const can = new Set(users);
  const names = await namesOf(
    tx,
    readers.filter((id) => can.has(id)),
  );
  return [...names.values()].sort(
    (a, b) =>
      (a.name ?? '').localeCompare(b.name ?? '') || a.membershipId.localeCompare(b.membershipId),
  );
}

export interface NewTask {
  readonly title: string;
  readonly detail: string;
  readonly assigneeId: string | null;
  readonly dueOn: string | null;
  /** The member who made it; null for one a template made. */
  readonly createdBy: string | null;
}

async function addTask(tx: Tx, task: NewTask): Promise<string> {
  const { id } = await tasksDb(tx)
    .insertInto('app.task')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      title: task.title,
      detail: task.detail,
      assignee_id: task.assigneeId,
      due_on: task.dueOn,
      automatic: task.createdBy === null,
      created_by: task.createdBy,
      updated_by: task.createdBy,
    }))
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

/** These tasks, open ones first and soonest due first, then the rest latest done first. */
async function readTasks(
  tx: Tx,
  taskIds: readonly string[],
  about: ReadonlyMap<string, TaskAbout> = new Map(),
  now = Date.now(),
): Promise<Task[]> {
  if (taskIds.length === 0) return [];
  const rows = await tasksDb(tx)
    .selectFrom('app.task')
    .select((eb) => [
      'id',
      'title',
      'detail',
      'status',
      'assignee_id',
      eb.cast<string | null>('due_on', 'text').as('due_on'),
      'automatic',
      'created_by',
      'created_at',
      'done_at',
      'updated_at',
    ])
    .where('id', 'in', [...taskIds])
    .execute();
  const names = await namesOf(tx, [
    ...rows.flatMap((row) => (row.assignee_id === null ? [] : [row.assignee_id])),
    ...rows.flatMap((row) => (row.created_by === null ? [] : [row.created_by])),
  ]);
  const member = (id: string | null) =>
    id === null ? null : (names.get(id) ?? { membershipId: id, name: null });
  const today = todayUtc(now);
  const rank = (row: (typeof rows)[number]) => (row.status === 'open' ? 0 : 1);
  return rows
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (a.status === 'open'
          ? (a.due_on ?? '9999-12-31').localeCompare(b.due_on ?? '9999-12-31')
          : (b.done_at?.getTime() ?? 0) - (a.done_at?.getTime() ?? 0)) ||
        a.created_at.getTime() - b.created_at.getTime(),
    )
    .map((row) => ({
      id: row.id,
      title: row.title,
      detail: row.detail,
      status: row.status,
      assignee: member(row.assignee_id),
      dueOn: row.due_on,
      overdueDays: row.status === 'open' ? overdueDays(row.due_on, today) : null,
      automatic: row.automatic,
      createdBy: member(row.created_by),
      createdAt: row.created_at.toISOString(),
      doneAt: row.done_at?.toISOString() ?? null,
      about: about.get(row.id) ?? null,
      updatedAt: row.updated_at.toISOString(),
    }));
}

/** The platform's tasks, as each tool's handlers reach them. */
export const tasksPlatform = { assignable, addTask, readTasks };

export type TasksPlatform = typeof tasksPlatform;

const notFound = () => new ApiError(404, undefined, { reason: 'not_found' });
const refuse = (status: number, detail: string, field?: string) =>
  new ApiError(
    status,
    detail,
    field === undefined ? undefined : { errors: [{ field, message: detail }] },
  );

/** What each of these tasks is about, by asking every owner. */
async function aboutAll(tx: Tx, owners: readonly TaskOwner[], taskIds: readonly string[]) {
  const found = new Map<string, TaskAbout & { permission: Permission }>();
  for (const owner of owners) {
    const answered = await owner.about(tx, taskIds);
    for (const [taskId, record] of answered) {
      found.set(taskId, { kind: owner.kind, ...record, permission: owner.permission });
    }
  }
  return found;
}

/** The platform's own task routes, given the tools that own tasks. */
export function taskRoutes(owners: readonly TaskOwner[], now = () => Date.now()): readonly Route[] {
  const mine: Handler<typeof getMyTasks> = async ({ tx, context }) => {
    const ids = (
      await tasksDb(tx)
        .selectFrom('app.task')
        .select('id')
        .where('assignee_id', '=', context.membership.id)
        .where('status', '=', 'open')
        .execute()
    ).map((row) => row.id);
    const about = await aboutAll(tx, owners, ids);
    const stored = new Map(
      (
        await tasksDb(tx).selectFrom('app.tenant_module').select(['module', 'enabled']).execute()
      ).map(({ module, enabled }) => [module, enabled]),
    );
    const on = (permission: Permission) => {
      const module = permission.split('.')[0] as ModuleId;
      return moduleOn(module, stored.get(module));
    };
    // A task on a record the member can no longer read, or of a tool that is
    // switched off, stays theirs, but out of this list: its page would not open.
    const readable = ids.filter((id) => {
      const record = about.get(id);
      return (
        record === undefined ||
        (context.membership.permissions.has(record.permission) && on(record.permission))
      );
    });
    const tasks = await readTasks(
      tx,
      readable,
      new Map([...about].map(([id, { kind, label, path }]) => [id, { kind, label, path }])),
      now(),
    );
    const answer: MyTasks = {
      tasks,
      counts: {
        open: tasks.length,
        overdue: tasks.filter((task) => (task.overdueDays ?? -1) > 0).length,
        dueThisWeek: tasks.filter(
          (task) => task.overdueDays !== null && task.overdueDays <= 0 && task.overdueDays > -7,
        ).length,
        noDate: tasks.filter((task) => task.dueOn === null).length,
      },
    };
    return answer;
  };

  const change: Handler<typeof changeTask> = async ({ tx, context, input }) => {
    const db = tasksDb(tx);
    const row = await db
      .selectFrom('app.task')
      .select((eb) => [
        'id',
        'title',
        'detail',
        'status',
        'assignee_id',
        eb.cast<string | null>('due_on', 'text').as('due_on'),
        'created_by',
      ])
      .where('id', '=', input.params.taskId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw notFound();
    const about = (await aboutAll(tx, owners, [row.id])).get(row.id);
    const me = context.membership.id;
    const reads = about !== undefined && context.membership.permissions.has(about.permission);
    if (!reads && row.created_by !== me && row.assignee_id !== me) {
      // A task the member may not even read looks missing; one they made or hold does not.
      if (about !== undefined && !context.membership.permissions.has(about.permission)) {
        throw notFound();
      }
      throw refuse(403, tasksMessages.notYours);
    }
    const asked: TaskChange = taskChangeSchema.parse(input.body);
    const next = {
      title: asked.title ?? row.title,
      detail: asked.detail ?? row.detail,
      status: asked.status ?? row.status,
      assignee_id: asked.assigneeId === undefined ? row.assignee_id : asked.assigneeId,
      due_on: asked.dueOn === undefined ? row.due_on : asked.dueOn,
    };
    if (next.assignee_id !== null && next.assignee_id !== row.assignee_id) {
      const can = await assignable(tx, about?.permission ?? 'platform.tasks.use');
      if (!can.some((member) => member.membershipId === next.assignee_id)) {
        throw refuse(400, tasksMessages.assignee, 'assigneeId');
      }
    }
    await db
      .updateTable('app.task')
      .set({
        ...next,
        done_by: next.status === 'open' ? null : me,
        updated_by: me,
      })
      .where('id', '=', row.id)
      .execute();
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    if (next.status !== row.status) {
      changes['app.task.status'] = { before: row.status, after: next.status };
    }
    if (next.assignee_id !== row.assignee_id) {
      changes['app.task.assignee_id'] = { before: row.assignee_id, after: next.assignee_id };
    }
    if (next.due_on !== row.due_on) {
      changes['app.task.due_on'] = { before: row.due_on, after: next.due_on };
    }
    await context.audit.record({
      action: 'platform.task.changed',
      entityId: row.id,
      changes,
      earlier: {
        ...(next.title !== row.title && { 'app.task.title': row.title }),
        ...(next.detail !== row.detail && { 'app.task.detail': row.detail }),
      },
    });
    const [task] = await readTasks(
      tx,
      [row.id],
      // Somebody who can no longer open the record is not told what it is called either.
      !reads
        ? new Map()
        : new Map([[row.id, { kind: about.kind, label: about.label, path: about.path }]]),
      now(),
    );
    if (task === undefined) throw notFound();
    return task;
  };

  return [route(getMyTasks, mine), route(changeTask, change, changeOf('app.task', 'taskId'))];
}

/** A tool's records that carry tasks through its own join table, as the platform's shared handlers reach them. */
export interface RecordTasks extends TaskOwner {
  /** The join table's column naming the record, classified, for the audit's change. */
  readonly column: string;
  /** Whether the record is there for the caller; a record they cannot reach is not. */
  exists(tx: Tx, recordId: string): Promise<boolean>;
  /** The ids of the tasks on the record. */
  taskIds(tx: Tx, recordId: string): Promise<readonly string[]>;
  /** Links a new task to the record. */
  link(tx: Tx, recordId: string, taskId: string): Promise<void>;
}

/**
 * The list and add routes for the tasks on one kind of a tool's records,
 * from recordTaskRoutes' two contracts and the parameter naming the record.
 * Adding needs the use of tasks; whom a task is for must be able to read
 * the record and use tasks too. The audit records the task's id and the
 * record's, never a title.
 */
export function recordTaskRouteList(
  contracts: { readonly list: RouteContract; readonly add: RouteContract },
  param: string,
  records: RecordTasks,
): readonly Route[] {
  type Args = Omit<Parameters<Handler<typeof getMyTasks>>[0], 'input'> & {
    input: { params: Record<string, string>; body?: unknown };
  };
  const recordOf = async (tx: Tx, input: Args['input']) => {
    const recordId = input.params[param];
    if (recordId === undefined || !(await records.exists(tx, recordId))) throw notFound();
    return recordId;
  };
  const list = async ({ tx, input }: Args): Promise<TaskList> => {
    const recordId = await recordOf(tx, input);
    const ids = await records.taskIds(tx, recordId);
    const [tasks, people] = await Promise.all([
      readTasks(tx, ids),
      assignable(tx, records.permission),
    ]);
    return { tasks, assignable: people };
  };
  const add = async ({ tx, context, input }: Args): Promise<TaskList> => {
    if (!context.membership.permissions.has('platform.tasks.use')) {
      throw refuse(403, tasksMessages.notYours);
    }
    const recordId = await recordOf(tx, input);
    const { title, detail, assigneeId, dueOn } = taskInputSchema.parse(input.body);
    if (assigneeId !== null) {
      const can = await assignable(tx, records.permission);
      if (!can.some((member) => member.membershipId === assigneeId)) {
        throw refuse(400, tasksMessages.assignee, 'assigneeId');
      }
    }
    const taskId = await addTask(tx, {
      title,
      detail,
      assigneeId,
      dueOn,
      createdBy: context.membership.id,
    });
    await records.link(tx, recordId, taskId);
    await context.audit.record({
      action: 'platform.task.added',
      entityId: taskId,
      changes: {
        [records.column]: { before: null, after: recordId },
        ...(assigneeId === null
          ? {}
          : { 'app.task.assignee_id': { before: null, after: assigneeId } }),
      },
    });
    return list({ tx, context, input });
  };
  return [
    { contract: contracts.list, handler: list as unknown as Route['handler'] },
    {
      contract: contracts.add,
      handler: add as unknown as Route['handler'],
      // A task has no replay of its own: the list answers again, with the task in it.
      replay: list as unknown as NonNullable<Route['replay']>,
    },
  ];
}
