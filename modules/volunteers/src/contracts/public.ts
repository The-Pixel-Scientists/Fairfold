// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading an organisation's open volunteering roles before signing in (ADR
// 0019, ADR 0035, ADR 0076). Every field here is published, so each schema
// is strict: `volunteers.public_roles(slug)` returns these columns and
// nothing else. No member, no volunteer and no count of either is here.
//
// Not found is one answer. An unknown slug, a suspended tenant, one with
// Volunteers switched off, one with nothing open, and a role that is not
// open all get the API's one not-found problem. Reading public fields is not
// a sensitive read, so neither route is audited.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { slugSchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

/** The most open roles the list holds. */
export const MAX_PUBLIC_ROLES = 200;

export const publicVolunteerRoleSchema = z.strictObject({
  id: idSchema,
  title: z.string().min(1).max(120),
  summary: z.string().min(1).max(300),
  description: z.string().max(5000),
  place: z.string().max(200),
  commitment: z.string().max(200),
  closesOn: z.iso.date().nullable(),
});

export type PublicVolunteerRole = z.infer<typeof publicVolunteerRoleSchema>;

/** Soonest to close first, under the organisation's own welcome. */
export const publicVolunteerRoleListSchema = z.strictObject({
  intro: z.string().max(2000),
  roles: z.array(publicVolunteerRoleSchema).max(MAX_PUBLIC_ROLES),
});

export type PublicVolunteerRoleList = z.infer<typeof publicVolunteerRoleListSchema>;

const publicRole = {
  audience: 'public',
  module: 'volunteers',
  permission: null,
  scope: null,
  method: 'GET',
} as const;

export const listPublicVolunteerRoles = defineRoute({
  ...publicRole,
  path: '/public/tenants/:slug/volunteering',
  summary: "List an active tenant's open volunteering roles, soonest to close first, up to 200",
  params: z.strictObject({ slug: slugSchema }),
  responses: { 200: publicVolunteerRoleListSchema },
});

export const getPublicVolunteerRole = defineRoute({
  ...publicRole,
  path: '/public/tenants/:slug/volunteering/:roleId',
  summary: "Read one of an active tenant's open volunteering roles",
  params: z.strictObject({ slug: slugSchema, roleId: idSchema }),
  responses: { 200: publicVolunteerRoleSchema },
});

/** Every route with no permission here, for the API's checks and review. */
export const publicVolunteerRoutes = {
  listPublicVolunteerRoles,
  getPublicVolunteerRole,
} as const;
