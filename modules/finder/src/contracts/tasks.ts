// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on a bid (issue 179, migration 0305): staff who can read
// it list them; staff who also use tasks add one. Changing a task, and
// each member's own list, are the platform's routes.

import { idSchema } from '@pixel-scientists/domain';
import { recordTaskRoutes } from '@pixel-scientists/domain/tasks';
import { z } from 'zod';

const routes = recordTaskRoutes({
  module: 'finder',
  permission: 'finder.bids.read',
  path: '/console/bid-manager/bids/:bidId/tasks',
  params: z.strictObject({ bidId: idSchema }),
  record: 'a bid',
});

export const bidTaskRoutes = {
  listBidTasks: routes.list,
  addBidTask: routes.add,
} as const;
