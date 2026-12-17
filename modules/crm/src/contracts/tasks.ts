// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on an organisation (issue 179, migration 0305): staff who can read
// it list them; staff who also use tasks add one. Changing a task, and
// each member's own list, are the platform's routes.

import { idSchema } from '@pixel-scientists/domain';
import { recordTaskRoutes } from '@pixel-scientists/domain/tasks';
import { z } from 'zod';

const routes = recordTaskRoutes({
  module: 'crm',
  permission: 'crm.records.read',
  path: '/console/crm/organisations/:organisationId/tasks',
  params: z.strictObject({ organisationId: idSchema }),
  record: 'an organisation',
});

export const organisationTaskRoutes = {
  listOrganisationTasks: routes.list,
  addOrganisationTask: routes.add,
} as const;

export const listOrganisationTasks = routes.list;
export const addOrganisationTask = routes.add;
