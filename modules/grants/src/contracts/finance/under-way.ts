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

export const underWaySchema = z.object({
  /** Started and not sent. */
  unsent: count,
  /** Of those, started in the last seven days, or null where too few are unsent to say. */
  startedLately: count.nullable(),
  /**
   * Of those, changed in the last seven days, or null as above. Mostly saves by
   * the applicant, though joining two CRM records that are one person counts too.
   */
  changedLately: count.nullable(),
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
