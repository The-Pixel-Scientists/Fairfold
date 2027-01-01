// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The roles a funder gives its team (issue 90). Fairfold ships roles as
// bundles of permissions (roles.ts); an administrator may change which of
// the grantable permissions a shipped role gives, put it back as shipped,
// and make roles of the funder's own from the same permissions. The
// administrator and data protection lead roles never change. A shipped
// role's name is the funder's wording; a role of its own is named here.

import { z } from 'zod';

import { defineRoute } from '../../api/route.ts';
import { idSchema } from '../../id.ts';
import type { Permission } from '../access.ts';
import { messages } from '../messages.ts';
import { changeableRoles, grantablePermissions, type Role } from '../roles.ts';
import { consoleRoleSchema } from './schemas.ts';

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

export const roleNameSchema = z
  .string()
  .trim()
  .min(1, { error: messages.enterRoleName })
  .max(60, { error: messages.roleNameTooLong })
  .refine((name) => !HIDDEN.test(name), { error: messages.tenantNameHidden })
  .refine((name) => /[\p{L}\p{N}]/u.test(name), { error: messages.tenantNameVisible });

/** Whether two role names read as one: case, accents and the number of spaces make no difference (#1194). */
export function sameRoleName(one: string, other: string): boolean {
  const spaced = (name: string) => name.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  return spaced(one).localeCompare(spaced(other), 'en', { sensitivity: 'base' }) === 0;
}

export const roleDescriptionSchema = z
  .string()
  .trim()
  .max(200, { error: messages.roleDescriptionTooLong })
  .refine((text) => !HIDDEN.test(text), { error: messages.tenantNameHidden });

/** Permissions a funder may put in a role, at least one, each once. */
export const rolePermissionsSchema = z
  .array(z.enum(grantablePermissions as [Permission, ...Permission[]]))
  .min(1, { error: messages.choosePermission })
  .refine((chosen) => new Set(chosen).size === chosen.length);

/** A role of the funder's own, made or changed. */
export const ownRoleSchema = z.strictObject({
  name: roleNameSchema,
  description: roleDescriptionSchema.default(''),
  permissions: rolePermissionsSchema,
});

/** A shipped role with the permissions the funder wants it to give. */
export const shippedRoleChangeSchema = z.strictObject({
  key: z.enum(changeableRoles as [Role, ...Role[]]),
  permissions: rolePermissionsSchema,
});

export type ShippedRoleChange = z.infer<typeof shippedRoleChangeSchema>;

/**
 * A role as the Roles page shows it. `kind` says where its permissions come
 * from: `fixed` and `shipped` as Fairfold ships them, `changed` from the
 * funder's change to a shipped role, `own` from a role the funder made.
 * `id` is the funder's row, for a changed or own role. `name` is set for a
 * role of the funder's own; a shipped role's name is its wording.
 * `holders` counts members and pending invitations with the role.
 */
export const teamRoleSchema = z.object({
  key: consoleRoleSchema,
  id: idSchema.nullable(),
  kind: z.enum(['fixed', 'shipped', 'changed', 'own']),
  name: z.string().nullable(),
  description: z.string(),
  permissions: z.array(z.string()),
  holders: z.int(),
  /** When its row last changed (ADR 0089); the start of 1970 for a role still as shipped. Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type TeamRole = z.infer<typeof teamRoleSchema>;

export const teamRolesAnswerSchema = z.object({
  roles: z.array(teamRoleSchema),
  /** What may go in a role, in the order the catalogue lists them. */
  grantable: z.array(z.string()),
});

export type TeamRolesAnswer = z.infer<typeof teamRolesAnswerSchema>;

const manage = {
  audience: 'console',
  module: 'platform',
  permission: 'platform.members.manage',
  scope: 'tenant',
} as const;

const change = { ...manage, stepUp: true } as const;

const roleParams = z.strictObject({ roleId: idSchema });

export const listTeamRoles = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/team/roles',
  summary: 'List the roles the team can hold, with what each lets people do',
  responses: { 200: teamRolesAnswerSchema },
});

export const createTeamRole = defineRoute({
  ...change,
  method: 'POST',
  idempotent: true,
  path: '/console/team/roles',
  summary: "Make a role of the funder's own from chosen permissions",
  body: ownRoleSchema,
  responses: { 201: teamRoleSchema },
});

export const updateTeamRole = defineRoute({
  ...change,
  method: 'PUT',
  refusesStale: true,
  path: '/console/team/roles/:roleId',
  summary: "Rename a role of the funder's own or change what it lets people do",
  params: roleParams,
  body: ownRoleSchema,
  responses: { 200: teamRoleSchema },
});

export const changeShippedRole = defineRoute({
  ...change,
  method: 'PUT',
  refusesStale: true,
  path: '/console/team/roles',
  summary: 'Change what a shipped role lets people do',
  body: shippedRoleChangeSchema,
  responses: { 200: teamRoleSchema },
});

export const removeTeamRole = defineRoute({
  ...change,
  method: 'DELETE',
  path: '/console/team/roles/:roleId',
  summary: "Remove a role of the funder's own nobody holds, or put a shipped role back as shipped",
  params: roleParams,
  responses: { 204: null },
});

export const teamRoleRoutes = {
  listTeamRoles,
  createTeamRole,
  updateTeamRole,
  changeShippedRole,
  removeTeamRole,
} as const;
