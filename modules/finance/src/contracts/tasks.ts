// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on a payment (issue 179, migration 0305): staff who can read
// it list them; staff who also use tasks add one. Changing a task, and
// each member's own list, are the platform's routes.

import { idSchema } from '@pixel-scientists/domain';
import { recordTaskRoutes } from '@pixel-scientists/domain/tasks';
import { z } from 'zod';

const routes = recordTaskRoutes({
  module: 'finance',
  permission: 'finance.payments.read',
  path: '/console/payments/requests/:requestId/tasks',
  params: z.strictObject({ requestId: idSchema }),
  record: 'a payment',
});

export const paymentTaskRoutes = {
  listPaymentTasks: routes.list,
  addPaymentTask: routes.add,
} as const;
