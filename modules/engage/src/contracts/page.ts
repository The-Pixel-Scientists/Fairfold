// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The public page of what the funder funds (#400, ADR 0071), as staff set it
// up and as anyone reads it. Staff choose its words and what it shows, look
// at the awards it would list, keep any award off it with a reason, and
// publish it. Until then the public sees nothing. The public side shows
// released awards and published stories and nothing else: an organisation by
// name, a person never.

import { idSchema } from '@pixel-scientists/domain';
import { slugSchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { engageMessages, says } from './messages.ts';
import { countSchema, cursorSchema, line, paragraphs, timestampSchema } from './schemas.ts';

/** Awards on one page of the public list, and of the console's. The database's own limit. */
export const AWARDS_PER_PAGE = 20;
/** Stories on one page of the public list. The database's own limit. */
export const STORIES_PER_PAGE = 12;

export const pageSettingsSchema = z.strictObject({
  heading: line(100, engageMessages.pageHeading),
  introduction: paragraphs(2000),
  showStories: z.boolean(),
  showAwards: z.boolean(),
  showAmounts: z.boolean(),
  /** Awards to people, listed as "An individual" and never by name. */
  includeIndividuals: z.boolean(),
  /** Awards released before this day are left out. Null lists every one. */
  awardsFrom: z.iso.date(says(engageMessages.awardsFrom)).nullable(),
});

export type PageSettings = z.infer<typeof pageSettingsSchema>;

export const publicPageSchema = z.object({
  /** Null until the page has been saved once. */
  id: idSchema.nullable(),
  settings: pageSettingsSchema,
  published: z.boolean(),
  updatedAt: timestampSchema.nullable(),
  /** Where anyone reads it on the portal, once it is published. */
  address: z.url(),
  /** Whether the grants tool is on: without it there are no awards to show. */
  hasGrants: z.boolean(),
  figures: z.object({
    /** Awards and stories the page shows, or would show once it is published. */
    awards: countSchema,
    stories: countSchema,
    heldBack: countSchema,
  }),
});

export type PublicPage = z.infer<typeof publicPageSchema>;

const awardViews = ['shown', 'held_back'] as const;

export const pageAwardQuerySchema = z.strictObject({
  view: z.enum(awardViews).default('shown'),
  /** Part of an organisation's name. */
  search: z.string().trim().min(1).max(100).optional(),
  cursor: cursorSchema.optional(),
});

export type PageAwardQuery = z.infer<typeof pageAwardQuerySchema>;

export const pageAwardSchema = z.object({
  applicationId: idSchema,
  /** Null for an award to a person, whom the page never names. */
  recipient: z.string().nullable(),
  programme: z.string(),
  round: z.string(),
  awardedOn: z.iso.date(),
  amountMinor: z.int().nullable(),
  currency: z.string().nullable(),
  /** Why staff keep it off the page. */
  heldBack: z.object({ reason: z.string(), at: timestampSchema }).nullable(),
});

export type PageAward = z.infer<typeof pageAwardSchema>;

export const pageAwardPageSchema = z.object({
  awards: z.array(pageAwardSchema),
  total: countSchema,
  nextCursor: cursorSchema.nullable(),
});

export type PageAwardPage = z.infer<typeof pageAwardPageSchema>;

export const holdBackSchema = z.strictObject({ reason: line(500, engageMessages.holdBack) });

export type HoldBack = z.infer<typeof holdBackSchema>;

// What anyone reads.

const pageNumber = z.coerce.number().int().min(1).max(5000).default(1);

export const fundingQuerySchema = z.strictObject({
  programme: idSchema.optional(),
  /** The year the funder's own year started in. */
  year: z.coerce.number().int().min(1900).max(2999).optional(),
  /** Part of an organisation's name. */
  search: z.string().trim().min(1).max(100).optional(),
  page: pageNumber,
});

export type FundingQuery = z.infer<typeof fundingQuerySchema>;

const fundingPageSchema = z.object({
  funder: z.string(),
  heading: z.string(),
  introduction: z.string(),
  showsStories: z.boolean(),
  showsAwards: z.boolean(),
  showsAmounts: z.boolean(),
  /** The month the funder's year starts in, from 1. */
  yearStartMonth: z.int().min(1).max(12),
  /** The awards the filters find, the organisations among them, and what they add up to. */
  found: countSchema,
  recipients: countSchema,
  amounts: z.array(z.object({ currency: z.string(), amountMinor: z.int() })),
  /** What there is to filter by, whatever is chosen now. */
  programmes: z.array(z.object({ id: idSchema, title: z.string(), awards: countSchema })),
  years: z.array(z.object({ year: z.int(), awards: countSchema })),
  awards: z.array(
    z.object({
      /** Null for an award to a person. */
      recipient: z.string().nullable(),
      programme: z.string(),
      round: z.string(),
      awardedOn: z.iso.date(),
      amountMinor: z.int().nullable(),
      currency: z.string().nullable(),
    }),
  ),
});

export type FundingPage = z.infer<typeof fundingPageSchema>;

export const fundingSchema = z.object({
  /** Null while the funder has no page published. */
  page: fundingPageSchema.nullable(),
});

export type Funding = z.infer<typeof fundingSchema>;

export const publicStorySchema = z.object({
  id: idSchema,
  title: z.string(),
  body: z.string(),
  publishedAt: timestampSchema,
  pictures: z.array(
    z.object({
      id: idSchema,
      altText: z.string(),
      caption: z.string().nullable(),
      credit: z.string().nullable(),
    }),
  ),
});

export type PublicStory = z.infer<typeof publicStorySchema>;

export const publicStoryPageSchema = z.object({
  /** The page's heading, for the way back to it. */
  heading: z.string(),
  found: countSchema,
  stories: z.array(publicStorySchema),
});

export type PublicStoryPage = z.infer<typeof publicStoryPageSchema>;

export const publicStoryReadSchema = z.object({ heading: z.string(), story: publicStorySchema });

export type PublicStoryRead = z.infer<typeof publicStoryReadSchema>;

export const publicStoriesQuerySchema = z.strictObject({ page: pageNumber });

export type PublicStoriesQuery = z.infer<typeof publicStoriesQuerySchema>;

export const slugParams = z.strictObject({ slug: slugSchema });
