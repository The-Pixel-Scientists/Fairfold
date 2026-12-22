// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on a fund (issue 179, migration 0305): staff who can read it
// list them, and staff who also use tasks add one. Changing a task, and
// each member's own list, are the platform's routes.

import { idSchema } from '@pixel-scientists/domain';
import { recordTaskRoutes } from '@pixel-scientists/domain/tasks';
import { z } from 'zod';

const routes = recordTaskRoutes({
  module: 'funds',
  permission: 'funds.records.read',
  path: '/console/funds/:fundId/tasks',
  params: z.strictObject({ fundId: idSchema }),
  record: 'a fund',
});

export const listFundTasks = routes.list;
export const addFundTask = routes.add;
