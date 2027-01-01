// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grant's lifecycle status and the staff roles on it, each over time
// (#205, migration 0260). Staff who can read submissions read both; staff
// who record decisions change them.
//
// - A status is one of five fixed keys, given from a date. The latest whose
//   day has come is the one that stands (#1134): one from a later date waits
//   for its day. Every earlier one stays in the history. Each funder names
//   the statuses through its wording (`grant_status.<key>`).
// - A role is held by one member at a time, from a start date to an end
//   date. Giving a role to someone ends the current holder's on the day
//   before. A funder names its roles through its wording
//   (`grant_role.<key>`); the table takes any such key, so roles of a
//   funder's own can follow without a migration.
// - Both are audited with keys, ids and dates only.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { enteredDay } from '@pixel-scientists/domain/platform';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

/** A grant's lifecycle statuses, in the order a grant usually moves through them, with the words shipped for each. */
export const lifecycleStatuses = {
  under_offer: 'Under offer',
  awarded: 'In delivery',
  offer_withdrawn: 'Offer withdrawn',
  completed: 'Completed',
  closed_incomplete: 'Closed incomplete',
} as const;

export type LifecycleStatus = keyof typeof lifecycleStatuses;

export const lifecycleStatusSchema = z.enum(
  Object.keys(lifecycleStatuses) as [LifecycleStatus, ...LifecycleStatus[]],
);

/** The roles every funder starts with, and their shipped words. */
export const defaultGrantRoles = {
  case_officer: 'Case officer',
  lead: 'Lead',
  director: 'Director',
  budget_holder: 'Budget holder',
  finance_contact: 'Finance contact',
} as const;

export type GrantRole = keyof typeof defaultGrantRoles;

/** A role key as stored: a wording key segment, so roles can be added later without a migration. */
export const grantRoleKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

/** The roles a member can be given today: the shipped ones, each named through the funder's wording. */
export const grantRoleSchema = z.enum(
  Object.keys(defaultGrantRoles) as [GrantRole, ...GrantRole[]],
);

const day = z.iso.date();

export const lifecycleSchema = z.object({
  /** The status that stands today, or null where none has been given or none has started. */
  status: z.object({ status: lifecycleStatusSchema, effectiveOn: day }).nullable(),
  /** The first status whose day is still to come, or null. */
  next: z.object({ status: lifecycleStatusSchema, effectiveOn: day }).nullable().default(null),
  /** Every status given, newest first. */
  history: z.array(
    z.object({
      id: idSchema,
      status: lifecycleStatusSchema,
      effectiveOn: day,
      recordedBy: z.object({ membershipId: idSchema, name: z.string().nullable() }),
      recordedAt: z.iso.datetime(),
    }),
  ),
  /** Every role held, current ones first, then the rest by when they ended. */
  roles: z.array(
    z.object({
      id: idSchema,
      role: grantRoleKeySchema,
      member: z.object({ membershipId: idSchema, name: z.string().nullable() }),
      startsOn: day,
      endsOn: day.nullable(),
    }),
  ),
});

export type Lifecycle = z.infer<typeof lifecycleSchema>;

export const statusInputSchema = z.strictObject({
  status: lifecycleStatusSchema,
  effectiveOn: enteredDay(),
});

export type StatusInput = z.infer<typeof statusInputSchema>;

export const roleInputSchema = z.strictObject({
  role: grantRoleSchema,
  membershipId: idSchema,
  startsOn: enteredDay(),
});

export type RoleInput = z.infer<typeof roleInputSchema>;

export const roleEndInputSchema = z.strictObject({ endsOn: enteredDay() });

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

const change = { ...read, permission: 'grants.decisions.record' } as const;

const submission = z.strictObject({ submissionId: idSchema });

export const getLifecycle = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/lifecycle',
  summary: "Read a grant's status history and the staff roles on it over time",
  params: submission,
  responses: { 200: lifecycleSchema },
});

export const setGrantStatus = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/lifecycle/status',
  summary: 'Give a grant a lifecycle status from a date',
  params: submission,
  body: statusInputSchema,
  responses: { 200: lifecycleSchema },
});

export const giveGrantRole = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/lifecycle/roles',
  summary: "Give a role on a grant to a member, ending the current holder's the day before",
  params: submission,
  body: roleInputSchema,
  responses: { 200: lifecycleSchema },
});

export const endGrantRole = defineRoute({
  ...change,
  method: 'POST',
  path: '/console/submissions/:submissionId/lifecycle/roles/:roleId/end',
  summary: 'End a role on a grant on a date',
  params: z.strictObject({ submissionId: idSchema, roleId: idSchema }),
  body: roleEndInputSchema,
  responses: { 200: lifecycleSchema },
});

/** Who changed what on the application and its grant, and when (#193). */
export const getSubmissionHistory = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/history',
  summary: 'Read the changes to a submission and its grant, newest first',
  params: submission,
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const lifecycleRoutes = {
  getLifecycle,
  getSubmissionHistory,
  setGrantStatus,
  giveGrantRole,
  endGrantRole,
} as const;

/** What is wrong with a status or role change, in the words of docs/CONTENT-STYLE.md. */
export const lifecycleMessages = {
  notAwarded: 'This application has no award. A grant gets a status and roles once it is awarded.',
  memberCannotView:
    'That member cannot view submissions, so they cannot hold a role on a grant. Choose someone who can.',
  roleEnded: 'That role has ended already.',
  endBeforeStart: 'The end date must be on or after the day the role started.',
  startBeforeCurrent:
    'The current holder started after that date. Choose a start date on or after the day they started.',
  paymentsWaiting:
    'A payment on this grant is with Payments and could still be paid. Take it back, under Budget, countries and payments, before you withdraw the offer. If it is in a payment run, ask whoever made the run to cancel it, or an approver to reject it, and then take the payment back.',
  sameHolder: 'That member holds this role already.',
} as const;
