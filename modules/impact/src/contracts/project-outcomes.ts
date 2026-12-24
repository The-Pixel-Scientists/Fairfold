// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What one of the charity's own projects achieved (ADR 0074), for its page
// in Activities: each framework it reports against, with every indicator's
// results from this project combined by the indicator's own rule, and the
// latest results behind them. The frameworks are the ones chosen on the
// project, and any it has results in already.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { indicatorUnits } from './frameworks.ts';
import { dateSchema, itemIdSchema } from './schemas.ts';

/** The most results listed, the latest first; the framework's page has the rest. */
export const MAX_PROJECT_RESULTS = 50;

export const projectOutcomesQuerySchema = z.strictObject({ projectId: idSchema });

export type ProjectOutcomesQuery = z.infer<typeof projectOutcomesQuerySchema>;

export const projectOutcomesSchema = z.object({
  /** The project's name. */
  name: z.string(),
  /** By name. */
  frameworks: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      archived: z.boolean(),
      /** In the framework's order. */
      indicators: z.array(
        z.object({
          id: itemIdSchema,
          name: z.string(),
          outcome: z.string(),
          unit: z.enum(indicatorUnits),
          unitLabel: z.string(),
          /** Null when the project has no result for it. */
          value: z.number().nullable(),
          resultCount: z.int().min(0),
          latestPeriodEnd: dateSchema.nullable(),
        }),
      ),
    }),
  ),
  /** Latest period first. */
  results: z.array(
    z.object({
      id: idSchema,
      frameworkId: idSchema,
      indicatorId: itemIdSchema,
      periodStart: dateSchema,
      periodEnd: dateSchema,
      value: z.number(),
      evidenceCount: z.int().min(0),
    }),
  ),
  /** Results past the first MAX_PROJECT_RESULTS. */
  more: z.int().min(0),
});

export type ProjectOutcomes = z.infer<typeof projectOutcomesSchema>;
