// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants register (#172): every award the funder has made, one row each,
// with what it is worth, what has been paid, what is due next and what is
// late. A grant is a submission whose decision accepted it with an amount;
// its id is the submission's, so the grant page reads the same records the
// submission's own tabs change. Rows carry ids, names, amounts and dates,
// which are internal; no answer or personal detail is in them.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import {
  customFieldKeySchema,
  customFieldSchema,
  customValuesSchema,
} from '@pixel-scientists/domain/platform';
import { z } from 'zod';
import { currencySchema } from '@pixel-scientists/domain/platform';

import { ratingCheckSchema, ratings, ratingSchema } from '../ratings/rating.ts';

/** Where a grant stands, in the order a grant moves through them. */
export const grantStatuses = {
  to_release: 'Decision not sent',
  agreement: 'Agreement not accepted',
  live: 'Live',
  withdrawn: 'Offer withdrawn',
  closed: 'Closed',
} as const;

export type GrantStatus = keyof typeof grantStatuses;

export const grantStatusSchema = z.enum(
  Object.keys(grantStatuses) as [GrantStatus, ...GrantStatus[]],
);

/**
 * What the register can be ordered by, and which way each runs unless told:
 * amounts from the largest and decisions from the latest. A grant with
 * nothing to sort by, such as no payment due, comes last either way. The
 * reddest rating comes first.
 */
export const grantSorts = {
  organisation: 'asc',
  status: 'asc',
  decided: 'desc',
  awarded: 'desc',
  paid: 'desc',
  remaining: 'desc',
  next_payment: 'asc',
  next_report: 'asc',
  officer: 'asc',
  rating: 'asc',
} as const satisfies Record<string, 'asc' | 'desc'>;

export type GrantSort = keyof typeof grantSorts;

export const grantSortSchema = z.enum(Object.keys(grantSorts) as [GrantSort, ...GrantSort[]]);

export const GRANT_PAGE_SIZE = 50;

/**
 * Filters for the register, all optional. `q` matches the organisation's
 * name; `organisation` keeps one organisation's grants, for its record in
 * CRM; `officer` is a membership id, or `me`; `late` keeps grants with a
 * progress report overdue. `field` and `value` keep grants whose own field
 * (issue 180) holds that choice, or yes or no. `page` counts from 1; `all`
 * answers every grant that matches on one page, for a download.
 */
export const grantQuerySchema = z.strictObject({
  q: z.string().trim().max(100).optional(),
  organisation: idSchema.optional(),
  programme: idSchema.optional(),
  status: grantStatusSchema.optional(),
  officer: z.union([idSchema, z.literal('me')]).optional(),
  late: z.literal('yes').optional(),
  /** A live grant's rating (ADR 0126); `none` is one with nothing to check. */
  rating: z.enum([...ratings, 'none']).optional(),
  /** Live grants that one check rates red or amber, whatever their rating is. */
  check: ratingCheckSchema.optional(),
  /**
   * Grants behind a scorecard's figure (ADR 0127): those with a report or a
   * payment that was late in the last 12 months, or with spending to compare
   * with a plan. A grant closed since can be among them.
   */
  measure: z.enum(['reports_on_time', 'payments_on_time', 'spending']).optional(),
  field: customFieldKeySchema.optional(),
  value: customFieldKeySchema.optional(),
  /** The next payment due first when left out. */
  sort: grantSortSchema.optional(),
  /** Left out, the way the sort usually runs. */
  dir: z.enum(['asc', 'desc']).optional(),
  page: z
    .string()
    .regex(/^[1-9][0-9]{0,3}$/)
    .optional(),
  all: z.literal('yes').optional(),
});

export type GrantQuery = z.infer<typeof grantQuerySchema>;

const named = z.object({ id: idSchema, title: z.string() });

/**
 * One grant in the register. Amounts are in minor units of the grant's own
 * currency, its round's (#144). Once closed, or its offer withdrawn, only a
 * payment still with Payments is left in `remainingMinor` (#1132).
 */
/** A rating as a list shows it, with the reasons for it. */
export const rowRatingSchema = z.object({
  /** Null is not rated: nothing to check. */
  rating: ratingSchema.nullable(),
  reasons: z.array(z.string()),
  /** Whether staff set it. */
  byHand: z.boolean(),
});

export const grantRowSchema = z.object({
  id: idSchema,
  organisation: z.object({ id: idSchema, name: z.string() }),
  programme: named,
  round: named,
  status: grantStatusSchema,
  currency: currencySchema,
  awardMinor: z.int(),
  paidMinor: z.int(),
  /** What the grantee has paid back, voided repayments left out. */
  repaidMinor: z.int().default(0),
  remainingMinor: z.int(),
  /** The first instalment not yet paid. */
  nextPayment: z.object({ dueOn: z.iso.date(), amountMinor: z.int() }).nullable(),
  /** The first progress report not yet accepted, and whether it is past its date. */
  nextReport: z.object({ dueOn: z.iso.date(), title: z.string(), late: z.boolean() }).nullable(),
  reportsLate: z.int(),
  officer: z.object({ membershipId: idSchema, name: z.string().nullable() }).nullable(),
  decidedAt: z.iso.datetime(),
  /** When it starts and ends as agreed now, and the end and award first agreed; null where nobody recorded one. */
  terms: z
    .object({
      startsOn: z.iso.date().nullable(),
      endsOn: z.iso.date().nullable(),
      firstEndsOn: z.iso.date().nullable(),
      firstAwardMinor: z.int(),
    })
    .nullable()
    .default(null),
  /**
   * How a grant is rated, with why: the checks that gave it, or the check or
   * the figure the register is filtered by. Null for a grant that is not
   * live, unless it is behind that figure.
   */
  rating: rowRatingSchema.nullable().default(null),
  /** Its values for the funder's own fields and warehouse figures, by key. */
  custom: customValuesSchema,
});

export type GrantRow = z.infer<typeof grantRowSchema>;

/** Totals over every grant the filters match, not just the page shown. */
export const grantTotalsSchema = z.object({
  grants: z.int(),
  live: z.int(),
  awardedMinor: z.int(),
  /** The part of what was awarded whose decision has not been sent to the applicant yet (#955). */
  unreleasedMinor: z.int().default(0),
  paidMinor: z.int(),
  /** What grantees have paid back, which is not taken off what was paid. */
  repaidMinor: z.int().default(0),
  remainingMinor: z.int(),
  /** Awarded and never to be paid, on grants that closed or whose offer was withdrawn. */
  releasedMinor: z.int().default(0),
  /** Instalments due in the next 90 days and not yet paid. */
  dueSoonMinor: z.int(),
  reportsLate: z.int(),
});

export type GrantTotals = z.infer<typeof grantTotalsSchema>;

export const grantRegisterSchema = z.object({
  /** The funder's base currency, which the totals are in. */
  currency: currencySchema,
  /**
   * Currencies of grants with no exchange rate recorded yet: those grants are
   * left out of the totals until one is.
   */
  missingRates: z.array(currencySchema),
  totals: grantTotalsSchema,
  grants: z.array(grantRowSchema),
  page: z.int(),
  pages: z.int(),
  /** Every programme with a grant, to filter by. */
  programmes: z.array(named),
  /** The funder's own fields on grants, in its order. */
  fields: z.array(customFieldSchema),
  /**
   * Figures from the funder's own warehouse, in the shape of its own fields:
   * those about the grant, then those about its organisation (ADR 0130).
   */
  figures: z.array(customFieldSchema).default([]),
});

export type GrantRegister = z.infer<typeof grantRegisterSchema>;

export const listGrants = defineRoute({
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
  method: 'GET',
  path: '/console/grants',
  summary: 'List every grant made, filtered and sorted, with totals and what is due or late',
  query: grantQuerySchema,
  responses: { 200: grantRegisterSchema },
});

/** Each programme's grants, live grants, awarded and paid, for the programmes list (#277). */
export const programmeFiguresSchema = z.object({
  /** The funder's base currency, which the amounts are in. */
  currency: currencySchema,
  /** Currencies with no exchange rate recorded yet, whose grants are left out of the amounts. */
  missingRates: z.array(currencySchema),
  /** Only programmes with a grant made; the same grants the register lists. */
  programmes: z.array(
    z.object({
      id: idSchema,
      grants: z.int(),
      live: z.int(),
      awardedMinor: z.int(),
      paidMinor: z.int(),
    }),
  ),
});

export type ProgrammeFigures = z.infer<typeof programmeFiguresSchema>;

export const getProgrammeFigures = defineRoute({
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
  method: 'GET',
  path: '/console/programme-figures',
  summary: "Each programme's grants, live grants, and what it has awarded and paid",
  responses: { 200: programmeFiguresSchema },
});

/**
 * What the funder awarded and paid each of its financial years, across
 * every programme (#281, #349): an award in the year it was decided, at its current
 * amount, and a payment in the year it was paid, whether staff recorded it,
 * Payments paid it or an earlier system did. In the base currency, as the
 * grant totals are.
 */
export const grantYearsSchema = z.object({
  currency: currencySchema,
  /** Currencies with no exchange rate recorded yet: their grants and payments are left out. */
  missingRates: z.array(currencySchema),
  /**
   * Each of the funder's financial years with an award or a payment, oldest
   * first (#349): `year` is the calendar year it starts in, `name` how the
   * accounts name it, "2025/26", or "2026" for a year from January.
   */
  years: z.array(
    z.object({
      year: z.int(),
      name: z.string(),
      awarded: z.int().nonnegative(),
      awardedMinor: z.int().nonnegative(),
      paidMinor: z.int().nonnegative(),
    }),
  ),
});

export type GrantYears = z.infer<typeof grantYearsSchema>;

export const getGrantYears = defineRoute({
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
  method: 'GET',
  path: '/console/grant-years',
  summary: 'Count what the funder awarded and paid each year, across every programme',
  responses: { 200: grantYearsSchema },
});

/**
 * Home's grant figures in one read of the register (#294): the funder's
 * totals, decisions not yet released, the member's own live grants and the
 * recent years.
 */
export const grantOverviewSchema = z.object({
  currency: currencySchema,
  missingRates: z.array(currencySchema),
  totals: grantTotalsSchema,
  /** Grants whose decision is recorded but not yet sent to the applicant. */
  unreleased: z.int().nonnegative(),
  /** The member's own live grants, as their case officer, and how many have a late report. */
  mine: z.object({ live: z.int().nonnegative(), late: z.int().nonnegative() }),
  years: grantYearsSchema.shape.years,
});

export type GrantOverview = z.infer<typeof grantOverviewSchema>;

export const getGrantOverview = defineRoute({
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
  method: 'GET',
  path: '/console/grant-overview',
  summary: "Sum up the funder's grants, and the member's own, for Home",
  responses: { 200: grantOverviewSchema },
});
