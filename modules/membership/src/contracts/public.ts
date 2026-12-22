// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What anyone reads before signing in: what membership is and costs, and the
// members who chose to be found, where the organisation opens its directory
// to everyone. Both read through functions of their own (migration 0463),
// which answer the same for an organisation that has nothing to show as for
// one that does not exist.

import { defineRoute } from '@pixel-scientists/domain/api';
import { slugSchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { directoryPersonSchema, directoryQuerySchema } from './directory.ts';
import { countSchema } from './schemas.ts';

export const MAX_PUBLIC_GRADES = 100;

export const publicGradeSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().max(80),
  who: z.enum(['person', 'organisation', 'either']),
  summary: z.string().max(300),
  criteria: z.string().max(4000),
  postNominals: z.string().max(20),
  priceMinor: z.int(),
  joiningMinor: z.int(),
  months: z.int().nullable(),
});

export type PublicGrade = z.infer<typeof publicGradeSchema>;

export const publicMembershipSchema = z.strictObject({
  intro: z.string().max(2000),
  currency: z.string(),
  grades: z.array(publicGradeSchema).max(MAX_PUBLIC_GRADES),
  /** Whether anyone may look through the members who chose to be found. */
  directory: z.boolean(),
});

export type PublicMembership = z.infer<typeof publicMembershipSchema>;

export const publicDirectorySchema = z.strictObject({
  items: z.array(directoryPersonSchema),
  total: countSchema,
  nextCursor: z.string().nullable(),
});

export type PublicDirectory = z.infer<typeof publicDirectorySchema>;

const publicRoute = {
  audience: 'public',
  module: 'membership',
  permission: null,
  scope: null,
  params: z.strictObject({ slug: slugSchema }),
} as const;

export const getPublicMembership = defineRoute({
  ...publicRoute,
  method: 'GET',
  path: '/public/tenants/:slug/membership',
  summary: 'Read what membership of an active tenant is and costs',
  responses: { 200: publicMembershipSchema },
});

export const searchPublicDirectory = defineRoute({
  ...publicRoute,
  method: 'POST',
  path: '/public/tenants/:slug/membership/directory',
  summary: 'Look through the members who chose to be found, where the tenant opens its directory',
  body: directoryQuerySchema,
  responses: { 200: publicDirectorySchema },
});

/** Every route with no permission here, for the API's checks and review. */
export const publicMembershipRoutes = { getPublicMembership, searchPublicDirectory } as const;
