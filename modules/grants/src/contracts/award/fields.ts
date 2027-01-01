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
  customFieldsSchema,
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
  refusesStale: true,
  summary: "Change a submission's values for the funder's own fields",
  params: submission,
  body: customValuesChangeSchema,
  responses: { 200: customFieldValuesSchema },
});

const programme = z.strictObject({ programmeId: idSchema });
const manageProgrammes = { ...read, permission: 'grants.programmes.manage' } as const;

/** A programme's values for the funder's own fields on programmes (migration 0320). */
export const getProgrammeFields = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/programmes/:programmeId/fields',
  summary: "Read a programme's values for the funder's own fields",
  params: programme,
  responses: { 200: customFieldValuesSchema },
});

export const updateProgrammeFields = defineRoute({
  ...manageProgrammes,
  method: 'PUT',
  refusesStale: true,
  path: '/console/programmes/:programmeId/fields',
  summary: "Change a programme's values for the funder's own fields",
  params: programme,
  body: customValuesChangeSchema,
  responses: { 200: customFieldValuesSchema },
});

/** The funder's own fields, for the builders of application and report forms to ask as questions. */
export const getFormFieldLibrary = defineRoute({
  ...manageProgrammes,
  method: 'GET',
  path: '/console/grant-form-fields',
  summary: "List the funder's own fields that application and report forms can ask",
  responses: { 200: customFieldsSchema },
});

export const submissionFieldRoutes = {
  getSubmissionFields,
  updateSubmissionFields,
  getProgrammeFields,
  getFormFieldLibrary,
  updateProgrammeFields,
} as const;
