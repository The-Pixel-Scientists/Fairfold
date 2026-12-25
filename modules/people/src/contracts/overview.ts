// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The landing page's answer to "what needs doing", and the figures over
// time. Both count; neither scores or orders a person.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { candidateSummarySchema } from './candidates.ts';
import { slotSchema } from './interviews.ts';
import { countSchema, daySchema, timestampSchema } from './schemas.ts';
import { stageKinds } from './settings.ts';
import { vacancySummarySchema } from './vacancies.ts';

export const overviewSchema = z.object({
  setUp: z.boolean(),
  timeZone: z.string(),
  now: z.object({
    openVacancies: countSchema,
    candidates: countSchema,
    interviewsThisWeek: countSchema,
    offersOut: countSchema,
  }),
  /** Work waiting for someone. */
  waiting: z.object({
    toApprove: countSchema,
    toAdvertise: countSchema,
    toSift: countSchema,
    /** Candidates the caller has been asked to score. */
    mine: countSchema,
    /** Vacancies past their closing time with shortlisting still to finish. */
    siftToFinish: countSchema,
    /** Candidates at interview with no time yet. */
    noSlot: countSchema,
    /** Interviews over with who came still to record. */
    attendance: countSchema,
    offersToAnswer: countSchema,
    checksToSee: countSchema,
    /** Candidates with a reference nobody has opened, for a caller who may. */
    referencesToRead: countSchema,
    /** Candidates in a closed vacancy with no outcome. */
    noOutcome: countSchema,
    /** Records due for deletion in the next month. */
    clearing: countSchema,
  }),
  /** Vacancies being advertised or chosen for, soonest to close first. */
  vacancies: z.array(vacancySummarySchema),
  /** The candidates who have waited longest where they are. */
  candidates: z.array(candidateSummarySchema),
  interviews: z.array(slotSchema),
});

export type Overview = z.infer<typeof overviewSchema>;

export const figuresQuerySchema = z.strictObject({
  /** The last month to show, `YYYY-MM`; this month when left out. */
  to: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  vacancy: idSchema.optional(),
});

export type FiguresQuery = z.infer<typeof figuresQuerySchema>;

export const figuresSchema = z.object({
  /** Twelve months, oldest first. */
  months: z.array(
    z.object({
      month: z.string(),
      applied: countSchema,
      opened: countSchema,
      hired: countSchema,
      declined: countSchema,
    }),
  ),
  /** Of those who applied in the year, how many ever reached each step. */
  reached: z.array(z.object({ kind: z.enum(stageKinds), candidates: countSchema })),
  /** Days from a job opening to its first accepted offer, among those filled in the year. */
  medianDaysToFill: z.int().nullable(),
  filled: countSchema,
  /** Offers answered in the year, and how many were accepted. */
  offersAnswered: countSchema,
  offersAccepted: countSchema,
  /** Where those who applied in the year heard of the job, and how many of them were hired. */
  heard: z.array(
    z.object({ source: z.string().nullable(), applied: countSchema, hired: countSchema }),
  ),
  /** Why people were not taken further in the year. */
  reasons: z.array(z.object({ reason: z.string(), candidates: countSchema })),
  vacancies: z.array(
    z.object({
      id: idSchema,
      title: z.string(),
      openedAt: timestampSchema.nullable(),
      applied: countSchema,
      interviewed: countSchema,
      hired: countSchema,
      daysToFill: z.int().nullable(),
    }),
  ),
  from: daySchema,
  to: daySchema,
});

export type Figures = z.infer<typeof figuresSchema>;
