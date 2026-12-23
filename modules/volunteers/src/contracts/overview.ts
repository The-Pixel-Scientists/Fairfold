// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The landing page's answer to "what needs doing", and the figures over
// time. Both count; neither scores a person.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { applicationSummarySchema, evidenceEntrySchema } from './people.ts';
import { countSchema, daySchema } from './schemas.ts';
import { shiftSummarySchema } from './shifts.ts';

export const overviewSchema = z.object({
  setUp: z.boolean(),
  now: z.object({
    active: countSchema,
    applying: countSchema,
    openRoles: countSchema,
    /** Confirmed hours in the last twelve months, in minutes. */
    minutesLastYear: countSchema,
  }),
  /** Work waiting for someone. */
  waiting: z.object({
    applications: countSchema,
    hours: countSchema,
    claimsToCheck: countSchema,
    claimsToApprove: countSchema,
    claimsToPay: countSchema,
    lapsingSoon: countSchema,
    lapsed: countSchema,
    /** Something a role asks for that an active volunteer has never shown. */
    missing: countSchema,
    /** Shifts that have ended with someone's attendance still to record. */
    attendance: countSchema,
    /** Places to fill on shifts in the next fortnight. */
    placesToFill: countSchema,
  }),
  /** The longest waiting applications, the next shifts with places to fill, and what lapses first. */
  applications: z.array(applicationSummarySchema),
  shifts: z.array(shiftSummarySchema),
  evidence: z.array(evidenceEntrySchema),
});

export type Overview = z.infer<typeof overviewSchema>;

export const figuresQuerySchema = z.strictObject({
  /** The last month to show, `YYYY-MM`; this month when left out. */
  to: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  role: idSchema.optional(),
});

export type FiguresQuery = z.infer<typeof figuresQuerySchema>;

export const figuresSchema = z.object({
  /** Twelve months, oldest first. */
  months: z.array(
    z.object({
      month: z.string(),
      minutes: countSchema,
      /** Different people with confirmed hours or a shift they came to. */
      gaveTime: countSchema,
      /** Active in any role on the month's last day, or today for this month. */
      active: countSchema,
      started: countSchema,
      left: countSchema,
      applied: countSchema,
      shiftPlaces: countSchema,
      shiftPlacesFilled: countSchema,
    }),
  ),
  /** Of those active twelve months before the last day shown, how many still are. */
  retention: z.object({ then: countSchema, still: countSchema }),
  /** How long people have stayed, among those who left in the year, in whole months. */
  medianStayMonths: z.int().nullable(),
  roles: z.array(
    z.object({ id: idSchema, title: z.string(), minutes: countSchema, active: countSchema }),
  ),
  leavingReasons: z.array(z.object({ reason: z.string().nullable(), people: countSchema })),
  /** The days the figures run between. */
  from: daySchema,
  to: daySchema,
});

export type Figures = z.infer<typeof figuresSchema>;
