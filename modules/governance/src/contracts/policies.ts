// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Policies (#394, ADR 0069). A policy has versions: one draft at a time,
// and approved ones that never change. The version in force is the approved
// one with the highest number whose date has come. Staff, trustees or both
// can be asked to read it, and each says once for each version that they
// have.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { governanceMessages, says } from './messages.ts';
import {
  dateSchema,
  line,
  namedSchema,
  pagedFields,
  pageSchema,
  paragraphs,
  timestampSchema,
  whole,
} from './schemas.ts';

export const POLICY_PAGE_SIZE = 50;
export const MAX_POLICY_WORDS = 100_000;
/** How long before a review is due the list says so. */
export const POLICY_WARNING_DAYS = 60;

export const policyNeeds = {
  review: 'Review due',
  draft: 'Draft to approve',
  none_in_force: 'No version in force',
  unread: 'Still to be read',
} as const;
export type PolicyNeed = keyof typeof policyNeeds;
const needs = Object.keys(policyNeeds) as [PolicyNeed, ...PolicyNeed[]];

export const policyInputSchema = z.strictObject({
  title: line(200, governanceMessages.policyTitle),
  summary: paragraphs(2000),
  category: line(100, governanceMessages.category),
  ownerId: idSchema.nullable(),
  boardId: idSchema.nullable(),
  reviewMonths: whole(1, 60, governanceMessages.months),
  nextReviewOn: dateSchema.nullable(),
  staffRead: z.boolean(),
  trusteesRead: z.boolean(),
});
export type PolicyInput = z.infer<typeof policyInputSchema>;

/** Saving the draft makes one if there is none. */
export const policyDraftSchema = z.strictObject({
  body: paragraphs(MAX_POLICY_WORDS),
  fileId: idSchema.nullable(),
  changeNote: paragraphs(2000),
});
export type PolicyDraft = z.infer<typeof policyDraftSchema>;

export const policyApprovalSchema = z
  .strictObject({
    approvedOn: dateSchema,
    effectiveOn: dateSchema,
    decisionId: idSchema.nullable(),
  })
  .refine(({ approvedOn, effectiveOn }) => effectiveOn >= approvedOn, {
    ...says(governanceMessages.effectiveOn),
    path: ['effectiveOn'],
  });
export type PolicyApproval = z.infer<typeof policyApprovalSchema>;

export const policyQuerySchema = z.strictObject({
  search: z.string().trim().max(100, says(governanceMessages.searchTooLong)).optional(),
  state: z.enum(['current', 'retired']).optional(),
  category: z.string().max(100).optional(),
  need: z.enum(needs).optional(),
  page: pageSchema,
});
export type PolicyQuery = z.infer<typeof policyQuerySchema>;

const inForceSchema = z.object({
  id: idSchema,
  number: z.int().min(1),
  approvedOn: dateSchema,
  effectiveOn: dateSchema,
});

export const policyRowSchema = z.object({
  id: idSchema,
  title: z.string(),
  category: z.string(),
  owner: namedSchema.nullable(),
  board: namedSchema.nullable(),
  inForce: inForceSchema.nullable(),
  /** Approved, and not in force until its date. */
  coming: inForceSchema.nullable(),
  /** The number the draft will have. */
  draft: z.int().nullable(),
  nextReviewOn: dateSchema.nullable(),
  reviewDue: z.boolean(),
  /** How many are asked to read the version in force, and how many have said they did. */
  asked: z.int().min(0),
  read: z.int().min(0),
  retiredOn: dateSchema.nullable(),
});
export type PolicyRow = z.infer<typeof policyRowSchema>;

export const policyListSchema = z.object({
  today: dateSchema,
  policies: z.array(policyRowSchema),
  ...pagedFields,
  figures: z.object({
    current: z.int(),
    retired: z.int(),
    review: z.int(),
    draft: z.int(),
    noneInForce: z.int(),
    unread: z.int(),
    /** Every reading asked for, and those done. */
    asked: z.int(),
    read: z.int(),
  }),
  categories: z.array(z.string()),
});
export type PolicyList = z.infer<typeof policyListSchema>;

const policyFileSchema = z.object({ id: idSchema, name: z.string(), bytes: z.int() });

export const policyVersionSchema = z.object({
  id: idSchema,
  number: z.int().min(1),
  body: z.string(),
  file: policyFileSchema.nullable(),
  changeNote: z.string(),
  approvedOn: dateSchema.nullable(),
  /** Who recorded the approval. */
  approvedBy: z.string().nullable(),
  effectiveOn: dateSchema.nullable(),
  decision: namedSchema.nullable(),
  updatedAt: timestampSchema,
});
export type PolicyVersion = z.infer<typeof policyVersionSchema>;

export const policySchema = policyRowSchema.extend({
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  today: dateSchema,
  summary: z.string(),
  reviewMonths: z.int(),
  staffRead: z.boolean(),
  trusteesRead: z.boolean(),
  /** Latest first, the draft included. */
  versions: z.array(policyVersionSchema),
  /** Everyone asked to read the version in force, those still to do so first. */
  readers: z.array(
    z.object({
      membershipId: idSchema,
      name: z.string().nullable(),
      trustee: z.boolean(),
      readAt: timestampSchema.nullable(),
    }),
  ),
});
export type Policy = z.infer<typeof policySchema>;

/** A policy in force, as anyone who works or sits here reads it. */
export const libraryPolicySchema = z.object({
  id: idSchema,
  title: z.string(),
  summary: z.string(),
  category: z.string(),
  versionId: idSchema,
  number: z.int(),
  effectiveOn: dateSchema,
  /** Whether the caller is asked to read it, and when they said they had. */
  asked: z.boolean(),
  readAt: timestampSchema.nullable(),
});
export type LibraryPolicy = z.infer<typeof libraryPolicySchema>;

export const policyLibrarySchema = z.object({ policies: z.array(libraryPolicySchema) });
export type PolicyLibrary = z.infer<typeof policyLibrarySchema>;

export const policyToReadSchema = libraryPolicySchema.extend({
  body: z.string(),
  file: policyFileSchema.nullable(),
  changeNote: z.string(),
});
export type PolicyToRead = z.infer<typeof policyToReadSchema>;

/** The version the reader had in front of them, so nobody confirms one they never saw. */
export const policyReadSchema = z.strictObject({ versionId: idSchema });
export type PolicyRead = z.infer<typeof policyReadSchema>;
