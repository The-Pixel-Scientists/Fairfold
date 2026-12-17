// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tasks on any record (issue 179): the `/tasks` subpath of the domain package.

import '../jitless/index.ts';

export { says as tasksSay, tasksMessages, type TasksMessage } from './messages.ts';
export { changeTask, getMyTasks, recordTaskRoutes, taskRoutes } from './routes.ts';
export {
  dueWords,
  MAX_TASK_DETAIL,
  MAX_TASK_TEMPLATES,
  MAX_TASK_TITLE,
  myTasksSchema,
  overdueDays,
  taskAboutSchema,
  taskChangeSchema,
  taskDetailSchema,
  taskInputSchema,
  taskListSchema,
  taskSchema,
  taskStatuses,
  taskStatusSchema,
  taskTitleSchema,
  type MyTasks,
  type Task,
  type TaskAbout,
  type TaskChange,
  type TaskInput,
  type TaskList,
  type TaskStatus,
} from './schemas.ts';
