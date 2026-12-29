// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How every live grant is doing, on one page: each grant the register calls
// live, with what the records say needs somebody, and one answer from its
// latest report.
//
// - A check counts things on one grant that somebody has to act on, by the
//   rules the grant's own page uses, so the two never disagree. A grant with
//   none has nothing outstanding.
// - The answer is to a question chosen from those the latest reports ask.
//   Only a report the grantee has sent, and staff have not sent back, is
//   read: one still being written, or being put right, is not theirs to read
//   yet. Only questions staff may see are offered, never one that is special
//   category, and only kinds of answer that compare at a glance: a choice,
//   yes or no, a number, an amount or a date.
// - An analyst sees the figures without the right to read applications. The
//   links to a grant and its reports, and the words a colleague gave for a
//   rating set by hand, are for those who may read applications (issue 569).

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { rowRatingSchema } from './register.ts';

/** What can need somebody on a grant, the most pressing first. */
export const grantChecks = {
  reports_late: 'Late reports',
  payments_late: 'Late payments',
  /** Open, and holding back an instalment that is past its date. */
  conditions_late: 'Conditions holding up a payment',
  /** Open and rated high or severe. */
  risks_high: 'High or severe risks',
  /** The end date has gone by and the grant has not been closed. */
  past_end: 'Past the end date',
  /** Sent by the grantee, and not yet accepted or sent back. */
  reports_to_read: 'Reports to review',
} as const;

export type GrantCheck = keyof typeof grantChecks;

export const grantCheckKeys = Object.keys(grantChecks) as [GrantCheck, ...GrantCheck[]];

const count = z.int().nonnegative();

/** How many of each a grant has; `past_end` is 1 or 0. */
export const grantCheckCountsSchema = z.object({
  reports_late: count,
  payments_late: count,
  conditions_late: count,
  risks_high: count,
  past_end: count,
  reports_to_read: count,
} satisfies Record<GrantCheck, typeof count>);

export type GrantCheckCounts = z.infer<typeof grantCheckCountsSchema>;

/** One answer, in the form's own words where it was a choice. */
export const reportedAnswerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('chosen'), words: z.array(z.string()) }),
  z.object({ kind: z.literal('yes_no'), yes: z.boolean() }),
  z.object({ kind: z.literal('number'), number: z.number() }),
  z.object({ kind: z.literal('amount'), amountMinor: z.int(), currency: currencySchema }),
  z.object({ kind: z.literal('date'), on: z.iso.date() }),
]);

export type ReportedAnswer = z.infer<typeof reportedAnswerSchema>;

const titled = z.object({ id: idSchema, title: z.string() });

export const grantProgressRowSchema = z.object({
  /** The submission's id, as a grant's always is. */
  id: idSchema,
  organisation: z.object({ id: idSchema, name: z.string() }),
  programme: titled,
  round: titled,
  officer: z.object({ membershipId: idSchema, name: z.string().nullable() }).nullable(),
  currency: currencySchema,
  awardMinor: count,
  paidMinor: count,
  startsOn: z.iso.date().nullable(),
  endsOn: z.iso.date().nullable(),
  checks: grantCheckCountsSchema,
  /**
   * Its rating today, by the organisation's own thresholds (ADR 0126). One set
   * by hand comes without its reason to a caller who cannot read applications.
   */
  rating: rowRatingSchema,
  /** The report that has been late the longest, one sent back and still due again included. */
  lateReport: z
    .object({
      title: z.string(),
      dueOn: z.iso.date(),
      /** When staff sent it back, where they did. */
      sentBackAt: z.iso.datetime().nullable(),
      /** How many reminders staff have sent about it. */
      reminders: count,
    })
    .nullable(),
  /** The report staff sent back last, while the grantee puts it right. */
  sentBack: z.object({ title: z.string(), at: z.iso.datetime() }).nullable(),
  /** The latest report the grantee sent, less any sent back. */
  latestReport: z
    .object({
      title: z.string(),
      sentAt: z.iso.datetime(),
      /** Whether this report asked the question chosen. */
      asked: z.boolean(),
      /** The answer to it, or null where it was not asked or not answered. */
      answer: reportedAnswerSchema.nullable(),
    })
    .nullable(),
});

export type GrantProgressRow = z.infer<typeof grantProgressRowSchema>;

export const MAX_PROGRESS_QUESTION = 1000;

/** `question` is one of the page's own `questions`, word for word. */
export const grantProgressQuerySchema = z.strictObject({
  question: z.string().min(1).max(MAX_PROGRESS_QUESTION).optional(),
});

export type GrantProgressQuery = z.infer<typeof grantProgressQuerySchema>;

export const grantProgressSchema = z.object({
  /** The day lateness is counted from, by the funder's own clock. */
  today: z.iso.date(),
  /** Those with the most checks first. */
  grants: z.array(grantProgressRowSchema),
  /** The questions the latest reports ask that one answer can be shown for, in the order asked. */
  questions: z.array(z.string()),
});

export type GrantProgress = z.infer<typeof grantProgressSchema>;

export const getGrantProgress = defineRoute({
  audience: 'console',
  module: 'grants',
  permission: 'grants.progress.read',
  scope: 'tenant',
  method: 'GET',
  path: '/console/grant-progress',
  summary: 'Read how every live grant is doing: what is late or waiting, and one answer reported',
  query: grantProgressQuerySchema,
  responses: { 200: grantProgressSchema },
});
