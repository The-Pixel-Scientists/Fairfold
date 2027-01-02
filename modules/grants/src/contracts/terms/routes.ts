// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What was first agreed on a grant, what is agreed now and what happened,
// side by side (ADR 0098): its start and end, its award, its payments, its
// reports and its budget. Staff who view applications read it; staff who
// record decisions change it.
//
// - What was first agreed is kept once, when the grantee accepts the
//   agreement or, with no agreement, when the first money moves, and never
//   changes. A part nobody recorded reads as not recorded. The dates of a
//   grant agreed before Fairfold kept them may be entered by hand.
// - The agreed dates change as a payment schedule does: directly until the
//   grantee accepts, and afterwards through a variation, which somebody else
//   approves. A date nobody has recorded yet may always be filled in. A
//   fellowship keeps its agreed dates on its own record.
// - The actual dates are recorded as they happen, and may be corrected.
// - A report's due date moves at once, with a reason, until it is sent.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { awardSchema } from '../award/routes.ts';
import { reportSchema } from '../reports/routes.ts';
import { askedInSchema } from '../variation-requests/kinds.ts';
import { says, termsMessages, type TermsMessage } from './messages.ts';

const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

const reason = z
  .string()
  .trim()
  .refine((value) => value !== '', { ...says(termsMessages.reason), abort: true })
  .refine((value) => value.length <= 2000, { ...says(termsMessages.reasonTooLong), abort: true })
  .refine((value) => !HIDDEN_IN_TEXT.test(value), says(termsMessages.hiddenCharacters));

/** A day within the years the database keeps. */
const day = z.iso
  .date(says(termsMessages.date))
  .refine((value) => value >= '1900-01-01' && value <= '2200-12-31', says(termsMessages.date));

/**
 * The last day a grant's own start or end may be given, the last year a budget
 * takes. Held to a new or changed day alone, by the handlers: one kept before
 * this was asked must still be saved with the days around it (#1078).
 */
export const LAST_GRANT_DAY = '2100-12-31';

/** Whether an end is on or after its start, where both are given. */
const inOrder = (start: string | null, end: string | null) =>
  start === null || end === null || start <= end;

const order = (path: string) => ({
  ...says(termsMessages.endBeforeStart satisfies TermsMessage),
  path: [path],
});

/** What made the first terms final, with the words the console shows after "Kept when". */
export const originalReasons = {
  agreement: 'the grantee accepted the agreement',
  payment: 'the first payment was sent to Payments or recorded as paid',
  variation: 'the first change was approved',
  closeout: 'the award was closed',
  earlier: 'the award was made, before Fairfold kept them',
} as const;

export type OriginalReason = keyof typeof originalReasons;

export const originalReasonSchema = z.enum(
  Object.keys(originalReasons) as [OriginalReason, ...OriginalReason[]],
);

const threeDates = z.object({
  /** As first agreed; null where nobody recorded it, or nothing is agreed yet. */
  original: z.iso.date().nullable(),
  /** As agreed now, after every change. */
  agreed: z.iso.date().nullable(),
  /** The day it happened, once it has. */
  actual: z.iso.date().nullable(),
});

const instalment = z.object({ dueOn: z.iso.date(), amountMinor: z.int() });

export const termsSchema = z.object({
  currency: currencySchema,
  /** When the first terms became final, and what made them so; null while they still change freely. */
  fixed: z.object({ at: z.iso.datetime(), because: originalReasonSchema }).nullable(),
  dates: z.object({
    /** A fellowship's agreed dates are its own, and change there. */
    heldBy: z.enum(['grant', 'fellowship']),
    startsOn: threeDates,
    endsOn: threeDates,
    /** How an agreed date already recorded changes. */
    change: z.enum(['directly', 'by_variation', 'never']),
    /** Whether the first dates may be entered by hand, because nobody recorded them at the time. */
    mayEnterOriginal: z.boolean(),
  }),
  award: z.object({
    originalMinor: z.int().nullable(),
    agreedMinor: z.int().nullable(),
    /** What has been paid. */
    actualMinor: z.int(),
  }),
  payments: z.object({
    /** Whether the schedule first agreed is known. */
    originalKnown: z.boolean(),
    /** Every payment first agreed or agreed now, the earliest first. */
    rows: z.array(
      z.object({
        id: idSchema,
        original: instalment.nullable(),
        agreed: instalment.nullable(),
        actual: z.object({ paidOn: z.iso.date(), amountMinor: z.int() }).nullable(),
      }),
    ),
  }),
  reports: z.array(
    threeDates.extend({
      id: idSchema,
      title: z.string(),
      /** Each time its due date moved, the latest first. */
      moves: z.array(
        z.object({
          id: idSchema,
          from: z.iso.date(),
          to: z.iso.date(),
          reason: z.string(),
          by: z.string().nullable(),
          at: z.iso.datetime(),
          /** The message it was asked for in, where one led to it. */
          askedIn: askedInSchema.nullable().default(null),
        }),
      ),
    }),
  ),
  budget: z.object({
    originalKnown: z.boolean(),
    rows: z.array(
      z.object({
        category: z.string(),
        originalMinor: z.int().nullable(),
        /** Null for a line taken out of the budget since. */
        agreedMinor: z.int().nullable(),
        actualMinor: z.int().nullable(),
      }),
    ),
  }),
  /** When the dates were last saved; null before they are. */
  updatedAt: z.iso.datetime().nullable(),
});

export type Terms = z.infer<typeof termsSchema>;
export type TermsPayment = Terms['payments']['rows'][number];
export type TermsReport = Terms['reports'][number];
export type TermsBudgetLine = Terms['budget']['rows'][number];

/** A grant's dates as staff save them, whole. */
export const grantDatesInputSchema = z
  .strictObject({
    startsOn: day.nullable(),
    endsOn: day.nullable(),
    startedOn: day.nullable(),
    endedOn: day.nullable(),
    /** The dates first agreed, where nobody recorded them at the time. Left out, they stay as they are. */
    original: z
      .strictObject({ startsOn: day.nullable(), endsOn: day.nullable() })
      .refine(({ startsOn, endsOn }) => inOrder(startsOn, endsOn), order('endsOn'))
      .optional(),
  })
  .refine(({ startsOn, endsOn }) => inOrder(startsOn, endsOn), order('endsOn'))
  .refine(({ startedOn, endedOn }) => inOrder(startedOn, endedOn), order('endedOn'));

export type GrantDatesInput = z.input<typeof grantDatesInputSchema>;

/** New dates for a grant whose agreement is accepted, for somebody else to approve. */
export const newDatesInputSchema = z
  .strictObject({
    /** Null where the grant has no start date recorded. */
    startsOn: day.nullable(),
    endsOn: day,
    reason,
  })
  .refine(({ startsOn, endsOn }) => inOrder(startsOn, endsOn), order('endsOn'));

export type NewDatesInput = z.input<typeof newDatesInputSchema>;

export const reportDueDateInputSchema = z.strictObject({ dueOn: day, reason });

export type ReportDueDateInput = z.input<typeof reportDueDateInputSchema>;

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

const change = { ...read, permission: 'grants.decisions.record' } as const;

const submission = z.strictObject({ submissionId: idSchema });

export const getTerms = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/terms',
  summary: "Read a grant's dates and values as first agreed, as agreed now and as they happened",
  params: submission,
  responses: { 200: termsSchema },
});

export const setGrantDates = defineRoute({
  ...change,
  method: 'PUT',
  refusesStale: true,
  path: '/console/submissions/:submissionId/dates',
  summary: "Record a grant's start and end, agreed and actual",
  params: submission,
  body: grantDatesInputSchema,
  responses: { 200: termsSchema },
});

export const requestNewDates = defineRoute({
  ...change,
  method: 'POST',
  idempotent: true,
  path: '/console/submissions/:submissionId/new-dates',
  summary: 'Ask for new start and end dates for a grant, as a variation somebody else approves',
  params: submission,
  body: newDatesInputSchema,
  responses: { 200: awardSchema },
});

export const moveReportDueDate = defineRoute({
  ...change,
  method: 'PUT',
  path: '/console/submissions/:submissionId/progress-reports/:reportId/due-date',
  refusesStale: true,
  summary: "Move a progress report's due date, with the reason",
  params: z.strictObject({ submissionId: idSchema, reportId: idSchema }),
  body: reportDueDateInputSchema,
  responses: { 200: reportSchema },
});

export const termsRoutes = {
  getTerms,
  setGrantDates,
  requestNewDates,
  moveReportDueDate,
} as const;
