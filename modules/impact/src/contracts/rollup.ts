// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A framework's results rolled up across the portfolio (#190): each
// indicator's figure for every programme beside its target, how many grants
// reported it, and its figure period by period, so a chart can show it over
// time. A second read lists the grants behind one indicator. Each figure is
// combined by the indicator's own rule, as the summary is (summary.ts), and
// takes the same query: one programme or all, and periods within the dates
// given. Nothing here names a person; grants are named as staff see them.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { impactMessages, says } from './messages.ts';
import { dateSchema, itemIdSchema } from './schemas.ts';

/** The most grants, and the most projects, the lists behind one indicator give, largest figure first. */
export const MAX_ROLLUP_GRANTS = 100;

/** One indicator's grants, for one programme or all, over periods within the dates given. */
export const indicatorGrantsQuerySchema = z
  .strictObject({
    indicatorId: itemIdSchema,
    programmeId: idSchema.optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .refine(({ from, to }) => from === undefined || to === undefined || from <= to, {
    ...says(impactMessages.periodOrder),
    path: ['to'],
  });

export type IndicatorGrantsQuery = z.infer<typeof indicatorGrantsQuerySchema>;

const figureShape = {
  /** Combined by the indicator's rule; null when there is nothing to combine. */
  value: z.number().nullable(),
  resultCount: z.int().min(0),
};

export const programmeRollupSchema = z.object({
  /** Null for results the funder recorded for no programme. */
  programmeId: idSchema.nullable(),
  ...figureShape,
  target: z.number().nullable(),
  towardsTarget: z.number().nullable(),
  baseline: z.number().nullable(),
  /** The grants whose reports gave a result. */
  grantCount: z.int().min(0),
});

export const periodRollupSchema = z.object({
  /** The end of the period, which orders it. */
  periodEnd: dateSchema,
  ...figureShape,
  target: z.number().nullable(),
});

export const indicatorRollupSchema = z.object({
  indicatorId: itemIdSchema,
  ...figureShape,
  /** The targets and baselines in range, combined by the same rule; null when none is set. */
  target: z.number().nullable(),
  /** What counts towards those targets, as on the framework's own page. */
  towardsTarget: z.number().nullable(),
  baseline: z.number().nullable(),
  grantCount: z.int().min(0),
  /** One entry for each programme with a result or a target, in the order of `programmes`. */
  byProgramme: z.array(programmeRollupSchema),
  /** One entry for each period end with a result or a target, earliest first. */
  byPeriod: z.array(periodRollupSchema),
});

export type IndicatorRollup = z.infer<typeof indicatorRollupSchema>;

export const frameworkRollupSchema = z.object({
  frameworkId: idSchema,
  version: z.int().min(1),
  /** The programmes with a result or a target, by title; null is the funder's own. */
  programmes: z.array(z.object({ id: idSchema.nullable(), title: z.string().nullable() })),
  /** How many grants reported any result in range. */
  grantCount: z.int().min(0),
  /** One entry for each of the framework's indicators, in the framework's order. */
  indicators: z.array(indicatorRollupSchema),
});

export type FrameworkRollup = z.infer<typeof frameworkRollupSchema>;

export const indicatorGrantsSchema = z.object({
  indicatorId: itemIdSchema,
  /** Largest figure first; for an indicator that falls, smallest first. */
  grants: z.array(
    z.object({
      applicationId: idSchema,
      /** The grant as staff see it, such as the organisation and the round. */
      label: z.string().nullable(),
      programmeId: idSchema.nullable(),
      ...figureShape,
      latestPeriodEnd: dateSchema,
    }),
  ),
  /** Grants past the first MAX_ROLLUP_GRANTS. */
  more: z.int().min(0),
  /** The funder's own projects, in the same order; none where Activities has none (ADR 0074). */
  projects: z.array(
    z.object({
      projectId: idSchema,
      name: z.string().nullable(),
      ...figureShape,
      latestPeriodEnd: dateSchema,
    }),
  ),
  /** Projects past the first MAX_ROLLUP_GRANTS. */
  moreProjects: z.int().min(0),
  /** The funder's own measurements, which name no grant and no project. */
  own: z.object(figureShape),
});

export type IndicatorGrants = z.infer<typeof indicatorGrantsSchema>;
