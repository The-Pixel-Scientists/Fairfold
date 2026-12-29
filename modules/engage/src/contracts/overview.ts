// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What needs doing in Communications, and what has gone out month by month:
// the figures on the section's first page. Counts only, never a name.

import { z } from 'zod';

import { countSchema } from './schemas.ts';

export const pageStates = ['published', 'off'] as const;

export const engageOverviewSchema = z.object({
  mailings: z.object({
    drafts: countSchema,
    /** Queued, set for later or going out now. */
    waiting: countSchema,
    /** Sent in the last week with emails that failed and can still be tried again. */
    toRetry: countSchema,
  }),
  stories: z.object({
    drafts: countSchema,
    /** Drafts whose people all agree, so somebody can publish them. */
    ready: countSchema,
    published: countSchema,
  }),
  events: z.object({
    upcoming: countSchema,
    /** Over, with people registered whose attendance nobody has recorded. */
    toRecord: countSchema,
  }),
  page: z.enum(pageStates),
  /** `stopped` where unsubscribes are not crossing to or from the linked service, and `behind` where the hourly update has not finished for some hours. Null where all is well or nothing is linked. */
  mailingService: z.enum(['stopped', 'behind']).nullable(),
  /** The last twelve months in the funder's time zone, oldest first. */
  months: z.array(
    z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      sent: countSchema,
      notSent: countSchema,
    }),
  ),
});

export type EngageOverview = z.infer<typeof engageOverviewSchema>;
