// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Applications under way: how many an open round has that are started and not
// sent. Staff see how many there are, and never what is in one, who is
// writing it or for which organisation: an application is the applicant's
// own until they send it. So these are counts of a whole round, and nothing
// here can be opened.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

const count = z.int().nonnegative();

/** The days "lately" covers in these counts, today included. */
export const LATELY_DAYS = 7;

/**
 * The fewest unsent applications whose recent activity is given. In a round
 * open to three named organisations, "one being written, none touched this
 * week" says who is falling behind, which staff are not to see.
 */
export const ENOUGH_UNSENT = 5;

/**
 * The fewest unsent applications whose recent activity is given as a number.
 * Below it a word stands in: with five being written, "none changed" would say
 * that all five have stalled, and one more or fewer the next day would say who
 * (issue 744). Each word covers at least two numbers, so none says all or none.
 */
export const ENOUGH_TO_COUNT = 20;

/** Roughly how much of a round a figure is, a third at a time. */
export const roughly = {
  few: 'Few or none',
  some: 'Some',
  most: 'Most or all',
} as const;

export type Roughly = keyof typeof roughly;

const roughlySchema = z.enum(Object.keys(roughly) as [Roughly, ...Roughly[]]);

/** One of this week's figures: a number, a word where few are being written, or null where too few are. */
const latelySchema = z.union([count, roughlySchema]).nullable();

export type Lately = z.infer<typeof latelySchema>;

/** What may be said of `figure` out of `unsent` applications being written. */
export function latelyOf(figure: number, unsent: number): Lately {
  if (unsent === 0 || unsent >= ENOUGH_TO_COUNT) return figure;
  if (unsent < ENOUGH_UNSENT) return null;
  if (figure * 3 < unsent) return 'few';
  return figure * 3 > unsent * 2 ? 'most' : 'some';
}

export const underWaySchema = z.object({
  /** Started and not sent. */
  unsent: count,
  /** Of those, started in the last seven days. */
  startedLately: latelySchema,
  /**
   * Of those, changed in the last seven days. Mostly saves by
   * the applicant, though joining two CRM records that are one person counts too.
   */
  changedLately: latelySchema,
  /** Sent, those since withdrawn included. */
  sent: count,
  sentLately: count,
});

export type UnderWay = z.infer<typeof underWaySchema>;

export const applicationsUnderWaySchema = z.object({
  /** Every round open now, the soonest to close first. */
  rounds: z.array(
    underWaySchema.extend({
      id: idSchema,
      title: z.string(),
      programme: z.object({ id: idSchema, title: z.string() }),
      closesAt: z.iso.datetime(),
      timezone: z.string(),
    }),
  ),
});

export type ApplicationsUnderWay = z.infer<typeof applicationsUnderWaySchema>;

export const getApplicationsUnderWay = defineRoute({
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
  method: 'GET',
  path: '/console/applications-under-way',
  summary: 'Count the applications started and not yet sent in each open round',
  responses: { 200: applicationsUnderWaySchema },
});
