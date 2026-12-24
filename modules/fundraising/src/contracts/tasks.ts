// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on an ask (issue 179, migration 0305): staff who can read it
// list them, and staff who also use tasks add one. Changing a task, and
// each member's own list, are the platform's routes.

import { idSchema } from '@pixel-scientists/domain';
import { recordTaskRoutes } from '@pixel-scientists/domain/tasks';
import { z } from 'zod';

const routes = recordTaskRoutes({
  module: 'fundraising',
  permission: 'fundraising.records.read',
  path: '/console/fundraising-asks/:askId/tasks',
  params: z.strictObject({ askId: idSchema }),
  record: 'an ask',
});

export const listAskTasks = routes.list;
export const addAskTask = routes.add;
