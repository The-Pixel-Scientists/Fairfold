// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A tenant's team as its admins see and change it (ADR 0010): members of the
// console and their pending invitations. Admins act on memberships only, so
// nothing here reaches an account's password, MFA or sessions.

import { z } from 'zod';

import { emailSchema } from '../../auth/schemas.ts';
import { idSchema } from '../../id.ts';
import { messages } from '../messages.ts';
import { customRoleKeySchema, offeredConsoleRoles, type Role } from '../roles.ts';

/** A shipped console role. Applicants are never invited (out of scope in MVP1). */
export const shippedConsoleRoleSchema = z.enum(offeredConsoleRoles as [Role, ...Role[]]);

/** The roles a team member can hold: a shipped console role or one of the funder's own (issue 90). */
export const consoleRoleSchema = z.union([shippedConsoleRoleSchema, customRoleKeySchema]);

/** The most roles one member holds. */
export const MAX_MEMBER_ROLES = 30;

/** At least one console role, each once. */
export const teamRolesSchema = z
  .array(consoleRoleSchema)
  .min(1, { error: messages.chooseRole })
  .max(MAX_MEMBER_ROLES)
  .refine((chosen) => new Set(chosen).size === chosen.length);

export const inviteSchema = z.strictObject({ email: emailSchema, roles: teamRolesSchema });

export const rolesChangeSchema = z.strictObject({ roles: teamRolesSchema });

export const memberStatuses = ['active', 'suspended'] as const;

/** A membership of the tenant. A removed one is no longer listed. */
export const memberSchema = z.object({
  /** The membership's id. */
  id: idSchema,
  /** From the member's person record; null when it has no name yet. */
  name: z.string().nullable(),
  email: z.string(),
  roles: z.array(consoleRoleSchema),
  status: z.enum(memberStatuses),
  /** When their roles or status last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type Member = z.infer<typeof memberSchema>;

/** A pending invitation, one that ran out among them. Accepted and revoked ones are not listed. */
export const invitationSchema = z.object({
  id: idSchema,
  email: z.string(),
  roles: z.array(consoleRoleSchema),
  expiresAt: z.iso.datetime(),
  /** The membership that sent it; null when the operator did. */
  invitedBy: idSchema.nullable().optional(),
  /** Whoever sent it has left or can no longer manage the team, so its link does not work. */
  ended: z.literal(true).optional(),
  /** Its time is up, so its link does not work. */
  expired: z.literal(true).optional(),
});

export type Invitation = z.infer<typeof invitationSchema>;

export const teamSchema = z.object({
  members: z.array(memberSchema),
  invitations: z.array(invitationSchema),
  /** The funder's own roles, by key, with the names it gave them (issue 90). None when left out. */
  ownRoles: z
    .array(z.object({ key: customRoleKeySchema, name: z.string(), description: z.string() }))
    .default([]),
});

export type Team = z.infer<typeof teamSchema>;
