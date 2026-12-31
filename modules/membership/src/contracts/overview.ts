// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The landing page's answer to "what needs doing", and membership over time.
// Both count people and money; neither scores or orders anyone.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { memberEventSummarySchema } from './events.ts';
import { applicationSummarySchema, memberSummarySchema } from './members.ts';
import { countSchema, daySchema } from './schemas.ts';

export const overviewSchema = z.object({
  setUp: z.boolean(),
  currency: z.string(),
  now: z.object({
    members: countSchema,
    organisations: countSchema,
    owedMinor: countSchema,
    /** Paid since the first of the month. */
    paidMinor: z.int(),
    comingEvents: countSchema,
  }),
  /** Work waiting for someone. */
  waiting: z.object({
    applications: countSchema,
    /** Applications a colleague has asked someone to approve. */
    toApprove: countSchema,
    unpaid: countSchema,
    /** Members whose term ends within the organisation's time to renew, with nothing paid. */
    renewals: countSchema,
    late: countSchema,
    over: countSchema,
    overdue: countSchema,
    /** Amounts paid towards a term that somebody left before it began. */
    paidAhead: countSchema,
    attendance: countSchema,
    reviews: countSchema,
    /** Organisations with nobody who is still their contact to write to. */
    noContact: countSchema,
  }),
  /** The applications that have waited longest. */
  applications: z.array(applicationSummarySchema),
  /** Members past the time allowed to renew, longest first. */
  over: z.array(memberSummarySchema),
  events: z.array(memberEventSummarySchema),
});

export type Overview = z.infer<typeof overviewSchema>;

export const figuresQuerySchema = z.strictObject({
  /** The last month to show, `YYYY-MM`; this month when left out. */
  to: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  grade: idSchema.optional(),
});

export type FiguresQuery = z.infer<typeof figuresQuerySchema>;

export const figuresSchema = z.object({
  currency: z.string(),
  from: daySchema,
  to: daySchema,
  /** Twelve months, oldest first. */
  months: z.array(
    z.object({
      month: z.string(),
      /** People and organisations with a term on the last day of the month, or today. */
      members: countSchema,
      joined: countSchema,
      lapsed: countSchema,
      left: countSchema,
      askedMinor: countSchema,
      paidMinor: z.int(),
    }),
  ),
  grades: z.array(z.object({ grade: z.string(), now: countSchema, yearAgo: countSchema })),
  /** Terms that ended in the year, and how many went on to another. */
  ended: countSchema,
  renewed: countSchema,
  reasons: z.array(z.object({ reason: z.string(), members: countSchema })),
  owedMinor: countSchema,
  writtenOffMinor: countSchema,
  events: z.object({ held: countSchema, places: countSchema, came: countSchema }),
  /** Members with a development target in the current year, and how many have reached it. */
  development: z.object({ withTarget: countSchema, met: countSchema }),
});

export type Figures = z.infer<typeof figuresSchema>;
