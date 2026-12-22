// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The data protection overview (#191): where each part of the work stands,
// for the member to see at a glance what needs doing first. Every part reads
// under privacy.overview.read, which the data protection lead holds without
// any permission to change a record. Every answer is counts, dates and ids:
// nothing here names a person or repeats what a breach or request says, so
// no read is audited.
//
// - Rights requests open, by days left on their clock, with the few due
//   soonest, and how many closed in the last 90 days.
// - Breaches by the step they wait for: an assessment, telling the ICO,
//   telling the people affected, or nothing more; with the ones whose
//   72-hour clock still runs.
// - DPIAs by status, with those whose review is due within 60 days or past.
// - Consent for one of the funder's purposes (the first in use unless one is
//   asked for, #289), month by month for a year: how many people started and
//   stopped holding it on any channel, and how many held it at the end of the
//   month, so each month adds up; and who holds it now, by channel.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { requestKinds } from './requests.ts';
import { dateSchema, timestampSchema } from './schemas.ts';

/** The most items each part lists by name. */
export const OVERVIEW_LIST = 5;

/** Days ahead a DPIA's review counts as coming up. */
export const REVIEW_AHEAD_DAYS = 60;

/** Months of consent history the overview shows, this one included. */
export const CONSENT_MONTHS = 12;

const count = z.int().min(0);

export const requestOverviewSchema = z.strictObject({
  open: count,
  overdue: count,
  /** Due today or within 7 days. */
  dueThisWeek: count,
  /** Due in 8 to 30 days. */
  dueThisMonth: count,
  /** Due in more than 30 days. */
  dueLater: count,
  paused: count,
  closedLast90Days: count,
  /** Open requests from the portal where the funder has not answered the last thing the person wrote. */
  awaitingReply: count,
  /** The one of those due soonest, to answer first. */
  awaitingFirst: idSchema.nullable(),
  holdsOpen: count,
  /** Open holds whose review date has come. */
  holdsToReview: count,
  soonest: z
    .array(
      z.strictObject({
        id: idSchema,
        kind: z.enum(requestKinds),
        dueOn: dateSchema,
        /** Negative once overdue. */
        daysLeft: z.int(),
      }),
    )
    .max(OVERVIEW_LIST),
});

export type RequestOverview = z.infer<typeof requestOverviewSchema>;

/** The step a breach waits for, from its latest assessment and what has been recorded. */
export const breachSteps = ['assess', 'tell_ico', 'tell_people', 'done'] as const;

export type BreachStep = (typeof breachSteps)[number];

export const breachOverviewSchema = z.strictObject({
  steps: z.strictObject({
    assess: count,
    tell_ico: count,
    tell_people: count,
    done: count,
  }),
  /** Breaches the ICO has not been told of whose 72 hours have not run out, soonest first. */
  clockRunning: z
    .array(
      z.strictObject({
        id: idSchema,
        becameAwareAt: timestampSchema,
        step: z.enum(breachSteps),
        hoursRemaining: count,
      }),
    )
    .max(OVERVIEW_LIST),
});

export type BreachOverview = z.infer<typeof breachOverviewSchema>;

export const dpiaOverviewSchema = z.strictObject({
  statuses: z.strictObject({
    draft: count,
    in_review: count,
    signed_off: count,
    review_due: count,
  }),
  /** Signed off with a review date past or within REVIEW_AHEAD_DAYS, soonest first. */
  reviews: z
    .array(
      z.strictObject({
        id: idSchema,
        title: z.string(),
        reviewOn: dateSchema,
        daysLeft: z.int(),
      }),
    )
    .max(OVERVIEW_LIST),
});

export type DpiaOverview = z.infer<typeof dpiaOverviewSchema>;

export const consentChannels = ['email', 'sms', 'phone', 'post'] as const;

/** Which of the funder's consent purposes to count; the first in use when left out (#289). */
export const consentOverviewQuerySchema = z.strictObject({
  purpose: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,39}$/)
    .optional(),
});

export type ConsentOverviewQuery = z.infer<typeof consentOverviewQuerySchema>;

export const consentOverviewSchema = z.strictObject({
  /** The purpose counted. */
  purpose: z.string(),
  /** The funder's purposes, in the order people see them, to choose from. */
  purposes: z.array(z.strictObject({ key: z.string(), label: z.string(), archived: z.boolean() })),
  /**
   * Oldest first, CONSENT_MONTHS of them, this month last. The holding at the
   * end of one month, plus the next month's `started`, less its `stopped`,
   * is the next month's `holding`.
   */
  months: z.array(
    z.strictObject({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      /** People who came to hold consent for the purpose during the month. */
      started: count,
      /** People who held it at the month's start and no longer did at its end. */
      stopped: count,
      /** People holding consent on any channel at the end of the month, or now for this month. */
      holding: count,
    }),
  ),
  /** People holding consent for the purpose now, by channel. */
  channels: z.strictObject({ email: count, sms: count, phone: count, post: count }),
});

export type ConsentOverview = z.infer<typeof consentOverviewSchema>;

/** Counts only, so a member who may read the overview needs no permission to change anything. */
const overview = {
  audience: 'console',
  module: 'privacy',
  scope: 'tenant',
  permission: 'privacy.overview.read',
} as const;

export const getRequestOverview = defineRoute({
  ...overview,
  method: 'GET',
  path: '/console/privacy-overview/requests',
  summary: 'Count open rights requests by days left, with the few due soonest',
  responses: { 200: requestOverviewSchema },
});

export const getBreachOverview = defineRoute({
  ...overview,
  method: 'GET',
  path: '/console/privacy-overview/breaches',
  summary: 'Count breaches by the step they wait for, with those whose 72 hours still run',
  responses: { 200: breachOverviewSchema },
});

export const getDpiaOverview = defineRoute({
  ...overview,
  method: 'GET',
  path: '/console/privacy-overview/dpias',
  summary: 'Count DPIAs by status, with the reviews due soonest',
  responses: { 200: dpiaOverviewSchema },
});

export const getConsentOverview = defineRoute({
  ...overview,
  method: 'GET',
  path: '/console/privacy-overview/consent',
  summary: 'Count the people who started, stopped and held consent for a purpose, month by month',
  query: consentOverviewQuerySchema,
  responses: { 200: consentOverviewSchema },
});

export const overviewRoutes = {
  getRequestOverview,
  getBreachOverview,
  getDpiaOverview,
  getConsentOverview,
} as const;

/** The step a breach waits for. */
export function breachStep(breach: {
  readonly latest: { readonly notifyIco: boolean; readonly notifySubjects: boolean } | null;
  readonly icoNotified: boolean;
  readonly subjectsNotified: boolean;
}): BreachStep {
  if (breach.latest === null) return 'assess';
  if (breach.latest.notifyIco && !breach.icoNotified) return 'tell_ico';
  if (breach.latest.notifySubjects && !breach.subjectsNotified) return 'tell_people';
  return 'done';
}

/** The months ending with `today`'s, oldest first, as `YYYY-MM`. */
export function monthsTo(today: string, count: number): string[] {
  const [year = 0, month = 1] = today.split('-').map(Number);
  return Array.from({ length: count }, (_, index) => {
    const offset = month - 1 - (count - 1 - index);
    const y = year + Math.floor(offset / 12);
    const m = ((offset % 12) + 12) % 12;
    return `${String(y)}-${String(m + 1).padStart(2, '0')}`;
  });
}

/** The month after `month`, `YYYY-MM`. */
export function nextMonth(month: string): string {
  const [year = 0, m = 1] = month.split('-').map(Number);
  return m === 12 ? `${String(year + 1)}-01` : `${String(year)}-${String(m + 1).padStart(2, '0')}`;
}

/** The instant midnight starts `date` (`YYYY-MM-DD`) in `timeZone`. */
export function startOfDayIn(date: string, timeZone: string): Date {
  const guess = Date.parse(`${date}T00:00:00Z`);
  const offsetAt = (instant: number) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(instant));
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const local = Date.UTC(
      part('year'),
      part('month') - 1,
      part('day'),
      part('hour'),
      part('minute'),
      part('second'),
    );
    return local - instant;
  };
  const first = guess - offsetAt(guess);
  return new Date(guess - offsetAt(first));
}
