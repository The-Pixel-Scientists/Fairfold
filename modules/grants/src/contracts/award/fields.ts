// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A submission's values for the funder's own fields (issue 180, migration
// 0261): the fields defined for applications and grants, read by anyone who
// reads submissions and changed by those who triage them. A change names
// only the fields it sets (null clears one) and keeps the rest. Each change
// writes `grants.application.fields_changed` naming the column, never a value.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import {
  customFieldValuesSchema,
  customValuesChangeSchema,
} from '@pixel-scientists/domain/platform';
import { z } from 'zod';

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

const submission = z.strictObject({ submissionId: idSchema });

export const getSubmissionFields = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/fields',
  summary: "Read a submission's values for the funder's own fields",
  params: submission,
  responses: { 200: customFieldValuesSchema },
});

export const updateSubmissionFields = defineRoute({
  ...read,
  permission: 'grants.applications.triage',
  method: 'PUT',
  path: '/console/submissions/:submissionId/fields',
  summary: "Change a submission's values for the funder's own fields",
  params: submission,
  body: customValuesChangeSchema,
  responses: { 200: customFieldValuesSchema },
});

export const submissionFieldRoutes = { getSubmissionFields, updateSubmissionFields } as const;
