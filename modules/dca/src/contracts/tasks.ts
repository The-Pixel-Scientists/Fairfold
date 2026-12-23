// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on a project (issue 179, migration 0305): staff who can read it
// list them, and staff who also use tasks add one. Changing a task, and
// each member's own list, are the platform's routes.

import { idSchema } from '@pixel-scientists/domain';
import { recordTaskRoutes } from '@pixel-scientists/domain/tasks';
import { z } from 'zod';

const routes = recordTaskRoutes({
  module: 'dca',
  permission: 'dca.records.read',
  path: '/console/projects/:projectId/tasks',
  params: z.strictObject({ projectId: idSchema }),
  record: 'a project',
});

export const listProjectTasks = routes.list;
export const addProjectTask = routes.add;
