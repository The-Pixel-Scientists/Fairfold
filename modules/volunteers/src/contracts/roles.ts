// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Roles people can volunteer in. An open one is on the portal for anyone to
// read; what it asks for comes from the organisation's own requirements.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { says, volunteersMessages } from './messages.ts';
import {
  choice,
  countSchema,
  daySchema,
  line,
  namedSchema,
  optionalLine,
  paragraphs,
  timestampSchema,
} from './schemas.ts';
import { requirementKinds } from './settings.ts';

export const roleStatuses = ['draft', 'open', 'closed'] as const;

export type RoleStatus = (typeof roleStatuses)[number];

export const MAX_ROLE_DESCRIPTION = 5000;

export const roleInputSchema = z.strictObject({
  title: line(120, volunteersMessages.roleTitle),
  summary: optionalLine(300),
  description: paragraphs(MAX_ROLE_DESCRIPTION),
  place: optionalLine(200),
  /** How much time it takes, in the organisation's words, such as "Two hours a week". */
  commitment: optionalLine(200),
  places: z
    .int(says(volunteersMessages.places))
    .min(1, says(volunteersMessages.places))
    .max(100_000, says(volunteersMessages.places))
    .nullable(),
  closesOn: z.iso.date(says(volunteersMessages.closesOn)).nullable(),
  applicationFormId: idSchema.nullable(),
  /** The member who looks after it. */
  leadId: idSchema.nullable(),
  requirementIds: z.array(idSchema).max(40),
});

export type RoleInput = z.infer<typeof roleInputSchema>;

export const roleStatusInputSchema = z.strictObject({
  status: choice(['open', 'closed'], volunteersMessages.roleStatus),
});

export type RoleStatusInput = z.infer<typeof roleStatusInputSchema>;

const roleShape = {
  id: idSchema,
  title: z.string(),
  summary: z.string(),
  place: z.string(),
  commitment: z.string(),
  status: z.enum(roleStatuses),
  places: z.int().nullable(),
  closesOn: daySchema.nullable(),
  lead: namedSchema.nullable(),
  /** People applying, active and paused in it now. */
  applying: countSchema,
  active: countSchema,
  paused: countSchema,
  updatedAt: timestampSchema,
};

export const roleSummarySchema = z.object(roleShape);

export type RoleSummary = z.infer<typeof roleSummarySchema>;

/** The most roles a list answer holds. */
export const MAX_LISTED_ROLES = 1000;

export const roleListSchema = z.object({
  roles: z.array(roleSummarySchema),
  /** True where there are more than the list holds: the first by title are listed. */
  truncated: z.boolean().optional(),
});

export type RoleList = z.infer<typeof roleListSchema>;

export const roleSchema = z.object({
  ...roleShape,
  description: z.string(),
  applicationFormId: idSchema.nullable(),
  /** The form's title, or null when it has none or it cannot be read. */
  applicationForm: z.string().nullable(),
  requirements: z.array(
    z.object({ id: idSchema, name: z.string(), kind: z.enum(requirementKinds) }),
  ),
  openedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  /** Confirmed hours given in the role, in minutes, ever and in the last twelve months. */
  minutes: countSchema,
  minutesLastYear: countSchema,
  /** Shifts to come, and the places on them still to fill. */
  shiftsToCome: countSchema,
  placesToFill: countSchema,
  /** Whether nobody has ever been in it, so it may be removed. */
  removable: z.boolean(),
});

export type Role = z.infer<typeof roleSchema>;

/** What a role can choose from. */
export const roleChoicesSchema = z.object({
  forms: z.array(namedSchema),
  members: z.array(namedSchema),
  requirements: z.array(
    z.object({ id: idSchema, name: z.string(), kind: z.enum(requirementKinds) }),
  ),
});

export type RoleChoices = z.infer<typeof roleChoicesSchema>;
