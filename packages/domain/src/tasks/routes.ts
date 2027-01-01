// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The platform's own task routes (issue 179): the caller's own open tasks,
// across every tool, and a change to one task. Each tool lists and adds
// the tasks on its own records through its own routes, which
// recordTaskRoutes shapes alike.

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';
import { idSchema } from '../id.ts';
import type { Permission } from '../platform/access.ts';
import type { ModuleId } from '../platform/modules.ts';
import {
  myTasksSchema,
  taskChangeSchema,
  taskInputSchema,
  taskListSchema,
  taskSchema,
} from './schemas.ts';

const use = {
  audience: 'console',
  module: 'platform',
  permission: 'platform.tasks.use',
  scope: 'tenant',
} as const;

export const getMyTasks = defineRoute({
  ...use,
  method: 'GET',
  path: '/console/tasks/mine',
  summary: "List the caller's open tasks, soonest due first",
  responses: { 200: myTasksSchema },
});

export const changeTask = defineRoute({
  ...use,
  method: 'PUT',
  refusesStale: true,
  path: '/console/tasks/:taskId',
  summary: 'Change a task: its title, detail, who does it, when it is due or where it stands',
  params: z.strictObject({ taskId: idSchema }),
  body: taskChangeSchema,
  responses: { 200: taskSchema },
});

export const taskRoutes = { getMyTasks, changeTask } as const;

/**
 * A tool's two routes for the tasks on one kind of its records: the list,
 * with whom a task may be given to, and the adding of one. `permission`
 * reads the record; adding also needs the use of tasks, which the handler
 * checks.
 */
export function recordTaskRoutes<
  const M extends ModuleId,
  const P extends Permission,
  const Path extends string,
  const Params extends z.ZodObject,
>(options: { module: M; permission: P; path: Path; params: Params; record: string }) {
  const base = {
    audience: 'console',
    module: options.module,
    permission: options.permission,
    scope: 'tenant',
    path: options.path,
    params: options.params,
  } as const;
  return {
    list: defineRoute({
      ...base,
      method: 'GET',
      summary: `List the tasks on ${options.record}, open first, with whom one may be given to`,
      responses: { 200: taskListSchema },
    }),
    add: defineRoute({
      ...base,
      method: 'POST',
      idempotent: true,
      summary: `Add a task to ${options.record}`,
      body: taskInputSchema,
      responses: { 200: taskListSchema },
    }),
  } as const;
}
