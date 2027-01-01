// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How many approvers each approval step needs, as an organisation sets it
// (ADR 0038, ADR 0052). A module ships each step with a count and, where it
// allows fewer, a floor; an organisation picks any number from the floor to
// MAX_APPROVERS. A change writes the next version of the workflow (rule 10)
// and needs step-up. Requests already made keep the count they were made
// under (rule 7). The routes take a workflow key, a step id and a number:
// no tenant, member or free text.

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';
import { currencySchema } from '../platform/money.ts';
import { authorityBandSchema } from './authority.ts';
import { MAX_APPROVERS, stepIdSchema, workflowKeySchema } from './definition.ts';

const count = z.int().min(1).max(MAX_APPROVERS);

export const approvalStepSettingSchema = z.strictObject({
  id: stepIdSchema,
  /** The step's shipped label, such as "Approve a payment run". */
  label: z.string(),
  /** How many distinct members must approve a request made from now on. */
  approvers: count,
  /** The fewest the organisation may set. */
  minApprovers: count,
  /** The most anyone may set. */
  maxApprovers: count,
  /** The count the module ships. */
  shippedApprovers: count,
  movesMoney: z.boolean(),
  /** How many active members hold the right to approve it, whoever asks. */
  holders: z.int().min(0).optional(),
  /**
   * What the organisation's delegated authority asks instead, by amount in
   * `currency`: none when every rule for it has ended. Left out where no rule
   * governs the step, or Governance is off, and the number here decides.
   */
  authority: z
    .strictObject({ currency: currencySchema, bands: z.array(authorityBandSchema) })
    .optional(),
});

export type ApprovalStepSetting = z.infer<typeof approvalStepSettingSchema>;

export const workflowSettingSchema = z.strictObject({
  key: workflowKeySchema,
  /** The organisation's latest version; 1 is the workflow as shipped. */
  version: z.int().min(1),
  steps: z.array(approvalStepSettingSchema),
  /** When anyone last changed one of its numbers (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type WorkflowSetting = z.infer<typeof workflowSettingSchema>;

/** The workflows of the modules that are switched on. */
export const approvalSettingsSchema = z.strictObject({
  workflows: z.array(workflowSettingSchema),
});

export type ApprovalSettings = z.infer<typeof approvalSettingsSchema>;

export const approverCountSchema = z.strictObject({
  key: workflowKeySchema,
  stepId: stepIdSchema,
  approvers: count,
});

export type ApproverCount = z.infer<typeof approverCountSchema>;

const settings = {
  audience: 'console',
  module: 'platform',
  permission: 'platform.settings.manage',
  scope: 'tenant',
  path: '/console/settings/approvals',
} as const;

export const readApprovalSettings = defineRoute({
  ...settings,
  method: 'GET',
  summary: 'List each approval step with how many approvers it needs',
  responses: { 200: approvalSettingsSchema },
});

export const setApprovers = defineRoute({
  ...settings,
  method: 'PUT',
  refusesStale: true,
  stepUp: true,
  summary: 'Change how many approvers an approval step needs',
  body: approverCountSchema,
  responses: { 200: approvalSettingsSchema },
});

export const approvalSettingsRoutes = { readApprovalSettings, setApprovers } as const;
