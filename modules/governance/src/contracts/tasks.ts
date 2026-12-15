// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on a meeting (issue 179, migration 0305): staff who can read
// it list them; staff who also use tasks add one. Changing a task, and
// each member's own list, are the platform's routes.

import { idSchema } from '@pixel-scientists/domain';
import { recordTaskRoutes } from '@pixel-scientists/domain/tasks';
import { z } from 'zod';

const routes = recordTaskRoutes({
  module: 'governance',
  permission: 'governance.records.read',
  path: '/console/board-meetings/:meetingId/tasks',
  params: z.strictObject({ meetingId: idSchema }),
  record: 'a meeting',
});

export const meetingTaskRoutes = {
  listMeetingTasks: routes.list,
  addMeetingTask: routes.add,
} as const;

export const listMeetingTasks = routes.list;
export const addMeetingTask = routes.add;
