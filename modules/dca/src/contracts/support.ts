// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Help given to a grantee beside its money: advice, training, a visit. It
// is recorded against the organisation, and against one of its grants or a
// project where it belongs to one.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { dcaMessages, says } from './messages.ts';
import { keyedSchema, namedPartySchema, staffSchema } from './projects.ts';
import {
  dateSchema,
  day,
  keyOf,
  pageSchema,
  paragraphs,
  searchSchema,
  timestampSchema,
  whole,
} from './schemas.ts';

export const SUPPORT_PAGE_SIZE = 25;

export const supportInputSchema = z.strictObject({
  granteeId: idSchema,
  grantId: idSchema.nullable(),
  projectId: idSchema.nullable(),
  kindKey: keyOf(dcaMessages.supportKind),
  givenOn: day(dcaMessages.supportDate),
  /** The staff time it took, where someone wants it counted. */
  minutes: whole(1, 100_000, dcaMessages.minutes).nullable(),
  givenById: idSchema,
  note: paragraphs(4000).refine((value) => value !== '', says(dcaMessages.supportNote)),
});

export type SupportInput = z.infer<typeof supportInputSchema>;

export const supportSchema = z.object({
  id: idSchema,
  grantee: namedPartySchema,
  grant: z.object({ id: idSchema, title: z.string() }).nullable(),
  project: z.object({ id: idSchema, name: z.string() }).nullable(),
  kind: keyedSchema,
  givenOn: dateSchema,
  minutes: z.int().nullable(),
  givenBy: staffSchema,
  note: z.string(),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type Support = z.infer<typeof supportSchema>;

export const supportQuerySchema = z.strictObject({
  q: searchSchema,
  kind: z.string().max(40).default(''),
  grantee: idSchema.optional(),
  grant: idSchema.optional(),
  project: idSchema.optional(),
  page: pageSchema,
});

export type SupportQuery = z.input<typeof supportQuerySchema>;

/** Latest first. The totals count everything the filter found. */
export const supportListSchema = z.object({
  support: z.array(supportSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
  minutes: z.int(),
  grantees: z.int(),
});

export type SupportList = z.infer<typeof supportListSchema>;

/** A grantee's grants, to say which one the help was about. */
export const granteeGrantsSchema = z.object({
  grants: z.array(z.object({ id: idSchema, title: z.string() })),
});

export type GranteeGrants = z.infer<typeof granteeGrantsSchema>;
