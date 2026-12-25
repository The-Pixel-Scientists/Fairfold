// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the cases in one of Case Management's services come to over some
// months, recorded as a result (ADR 0092). Case Management counts them:
// how many people were referred, how many cases started or closed, and how
// many reached an outcome of the framework the service works towards. As
// with a form's answers, nothing counts by itself. A member chooses the
// months and what to count, and the server counts again as it records.
//
// A number from 1 to 4 could point to a person, so it is never offered or
// recorded. Reading or recording these takes the permission to see Case
// Management's figures as well as Impact's own.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { indicatorUnits } from './frameworks.ts';
import { impactMessages, says } from './messages.ts';
import { dateSchema, itemIdSchema, paragraphs } from './schemas.ts';

/** The most results listed, the latest first; the framework's page has the rest. */
export const MAX_CASEWORK_RESULTS = 50;

/** How many finished months can be counted, back from the last one. */
export const CASEWORK_MONTHS = 36;

/** A count below this, other than none, could point to a person, so no result holds one. */
export const FEWEST_CASES = 5;

/** What can be counted. The last two are of the cases closed, for one outcome. */
export const caseworkMeasures = [
  'referred',
  'opened',
  'closed',
  'reached',
  'reached_or_partly',
] as const;

export type CaseworkMeasure = (typeof caseworkMeasures)[number];

/** Whether a measure is about one outcome, which the request then names. */
export const ofAnOutcome = (measure: CaseworkMeasure): boolean =>
  measure === 'reached' || measure === 'reached_or_partly';

/** A calendar month, `YYYY-MM`. */
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

const inOrder = ({ from, to }: { from?: string | undefined; to?: string | undefined }) =>
  from === undefined || to === undefined || from <= to;

/** A service's numbers between two months, both counted; without them, in the last finished month. */
export const caseworkFiguresQuerySchema = z
  .strictObject({
    serviceId: idSchema,
    from: monthSchema.optional(),
    to: monthSchema.optional(),
  })
  .refine(inOrder, { ...says(impactMessages.monthOrder), path: ['to'] });

export type CaseworkFiguresQuery = z.infer<typeof caseworkFiguresQuerySchema>;

export const caseworkFiguresSchema = z.object({
  /** The service's name. */
  service: z.string(),
  /** The framework its cases close against; null for none, or one that is archived. */
  framework: z.object({ id: idSchema, name: z.string() }).nullable(),
  /** The last month that has finished, the latest that can be counted. */
  lastMonth: monthSchema,
  /** The framework's indicators that count things or people. */
  indicators: z.array(
    z.object({
      indicatorId: itemIdSchema,
      name: z.string(),
      outcome: z.string(),
      unit: z.enum(indicatorUnits),
      unitLabel: z.string(),
    }),
  ),
  /** What can be counted, and what it comes to. */
  counts: z.array(
    z.object({
      measure: z.enum(caseworkMeasures),
      outcomeId: itemIdSchema.nullable(),
      outcome: z.string().nullable(),
      /** Null when it is from 1 to 4. */
      count: z.int().min(0).nullable(),
    }),
  ),
  /** What was recorded from this service, latest period first. */
  results: z.array(
    z.object({
      id: idSchema,
      frameworkId: idSchema,
      indicator: z.string(),
      unit: z.enum(indicatorUnits),
      unitLabel: z.string(),
      periodStart: dateSchema,
      periodEnd: dateSchema,
      value: z.number(),
    }),
  ),
  /** Results past the first MAX_CASEWORK_RESULTS. */
  moreResults: z.int().min(0),
});

export type CaseworkFigures = z.infer<typeof caseworkFiguresSchema>;

export const caseworkFigureInputSchema = z
  .strictObject({
    serviceId: idSchema,
    indicatorId: itemIdSchema,
    measure: z.enum(caseworkMeasures),
    outcomeId: itemIdSchema.nullable(),
    from: monthSchema,
    to: monthSchema,
    note: paragraphs(2000),
  })
  .refine(inOrder, { ...says(impactMessages.monthOrder), path: ['to'] })
  .refine(({ measure, outcomeId }) => ofAnOutcome(measure) === (outcomeId !== null), {
    ...says(impactMessages.outcome),
    path: ['outcomeId'],
  });

export type CaseworkFigureInput = z.infer<typeof caseworkFigureInputSchema>;
