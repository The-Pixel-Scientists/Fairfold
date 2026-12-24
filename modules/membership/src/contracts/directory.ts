// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The directory of members who chose to be found. Nobody is in it until they
// ask, each line is what they wrote for others to read, and their email
// address shows only where they ticked the box. The organisation decides
// whether it is for members or for anyone.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { membershipMessages, says } from './messages.ts';
import { countSchema, optionalLine, paragraphs } from './schemas.ts';

export const MAX_INTERESTS = 20;

export const directoryEntryInputSchema = z.strictObject({
  shown: z.boolean(),
  /** Whether they agreed to be read by anyone, and not by other members alone. */
  forAnyone: z.boolean(),
  about: paragraphs(1000),
  /** Roughly where they are, in their own words. */
  place: optionalLine(100),
  link: optionalLine(300).refine(
    (value) => value === '' || (/^https:\/\/[^\s<>"]+$/.test(value) && URL.canParse(value)),
    says(membershipMessages.link),
  ),
  showEmail: z.boolean(),
  interestIds: z.array(idSchema).max(MAX_INTERESTS, says(membershipMessages.interests)),
});

export type DirectoryEntryInput = z.infer<typeof directoryEntryInputSchema>;

/** The words searched for may be a name, so they go in the body and never in a URL. */
export const directoryQuerySchema = z.strictObject({
  words: z.string().trim().max(100).optional(),
  interest: idSchema.optional(),
  cursor: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,600}$/)
    .optional(),
});

export type DirectoryQuery = z.infer<typeof directoryQuerySchema>;

export const directoryPersonSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  organisation: z.boolean(),
  grade: z.string(),
  postNominals: z.string(),
  about: z.string(),
  place: z.string(),
  link: z.string(),
  email: z.string().nullable(),
  interests: z.array(z.string()),
});

export type DirectoryPerson = z.infer<typeof directoryPersonSchema>;

export const directoryPageSchema = z.strictObject({
  items: z.array(directoryPersonSchema),
  total: countSchema,
  nextCursor: z.string().nullable(),
});

export type DirectoryPage = z.infer<typeof directoryPageSchema>;
