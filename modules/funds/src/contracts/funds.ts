// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Funds, and where each stands. A fund holds what the donor asked for in
// words, for a person to read, and beside it the limits the service can
// check: the dates it may be spent between, the programmes it may pay for
// and the kinds of spending it allows.
//
// Every figure is worked out from Fairfold's own awards and payments, and
// none is a balance (ADR 0041). Figures are in the fund's own currency;
// totals are given for each currency and never added across them.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { leftSchema } from './left.ts';
import { fundsMessages, says } from './messages.ts';
import { periodSchema } from './periods.ts';
import {
  dateSchema,
  dayInRange,
  line,
  pageSchema,
  paragraphs,
  searchSchema,
  timestampSchema,
} from './schemas.ts';
import { fundTypeSchema } from './settings.ts';

/** The kinds of spending a fund may be used for. */
export const fundUses = ['grants', 'activities', 'costs'] as const;

export type FundUse = (typeof fundUses)[number];

export const fundUseLabels: Readonly<Record<FundUse, string>> = {
  grants: 'Grants',
  activities: "The charity's own activities",
  costs: 'Support and running costs',
};

export const FUNDS_PAGE_SIZE = 25;

export const fundCodeSchema = z
  .string()
  .trim()
  .refine(
    (value) => /^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$/.test(value),
    says(fundsMessages.fundCode),
  );

export const fundInputSchema = z
  .strictObject({
    name: line(200, fundsMessages.fundName),
    /** What the finance system knows the fund by. */
    code: fundCodeSchema.nullable(),
    typeKey: z.string().max(40, says(fundsMessages.fundType)),
    currency: currencySchema,
    description: paragraphs(2000),
    /** What the donor asked for, in words. */
    restriction: paragraphs(4000),
    donorId: idSchema.nullable(),
    uses: z
      .array(z.enum(fundUses))
      .min(1, says(fundsMessages.uses))
      .max(fundUses.length)
      .refine((uses) => new Set(uses).size === uses.length, says(fundsMessages.uses)),
    /** The programmes it may pay for. None means any. */
    programmeIds: z
      .array(idSchema)
      .max(200, says(fundsMessages.programmes))
      .refine((ids) => new Set(ids).size === ids.length, says(fundsMessages.programmes)),
    spendFrom: dateSchema.nullable(),
    spendBy: dateSchema.nullable(),
    /** Part of it is capital, which is kept and not spent. */
    keepsCapital: z.boolean(),
    /** Gifts and Gift Aid add to the capital. */
    giftsToCapital: z.boolean(),
    /**
     * The first day a change to that covers. Gifts that reached the bank before
     * it stay as they were. Null covers every gift the fund has had, which
     * changes the statements for past days. Where `giftsToCapital` has not
     * changed, a day replaces the first day of the last change, and null
     * leaves it alone.
     */
    giftsToCapitalFrom: dayInRange.nullable().default(null),
    /** The donor is asked about each award. */
    askDonor: z.boolean(),
  })
  .refine(({ keepsCapital, giftsToCapital }) => keepsCapital || !giftsToCapital, {
    ...says(fundsMessages.giftsToCapital),
    path: ['giftsToCapital'],
  })
  .refine(
    ({ spendFrom, spendBy }) => spendFrom === null || spendBy === null || spendBy >= spendFrom,
    { ...says(fundsMessages.spendBy), path: ['spendBy'] },
  );

export type FundInput = z.infer<typeof fundInputSchema>;

/**
 * Where a budget stands, in minor units of the fund's currency. `spent` is
 * what has been paid less what came back, `promised` is what is agreed and
 * not yet paid, and `free` is what the budget has left after both: below
 * zero when it is over, and null with no budget to compare with.
 */
export const figuresSchema = z.object({
  budgetMinor: z.int().nullable(),
  spentMinor: z.int(),
  promisedMinor: z.int(),
  freeMinor: z.int().nullable(),
});

export type Figures = z.infer<typeof figuresSchema>;

const named = z.object({ id: idSchema, name: z.string() });

/** A fund as a list shows it, with its figures in one period. */
export const fundRowSchema = z.object({
  id: idSchema,
  name: z.string(),
  code: z.string().nullable(),
  type: fundTypeSchema.pick({ key: true, label: true, treatment: true }),
  currency: currencySchema,
  spendBy: dateSchema.nullable(),
  /** Days from the funder's today to `spendBy`: 0 on the day, negative after. Null for no last day. */
  daysLeft: z.int().nullable(),
  closedAt: timestampSchema.nullable(),
  figures: figuresSchema,
  /** Come in over the same time as the figures, less what went back. */
  receivedMinor: z.int(),
  /** What is left in it today, whatever the period. Null with no figure from the accounts to start from. */
  left: leftSchema.nullable(),
  /** Promised with no payment date yet, so in no period. */
  undatedMinor: z.int(),
});

export type FundRow = z.infer<typeof fundRowSchema>;

export const fundShows = [
  'open',
  'over',
  'short',
  'ending',
  'unbudgeted',
  'closed',
  'all',
] as const;

export type FundShow = (typeof fundShows)[number];

export const fundShowLabels: Readonly<Record<FundShow, string>> = {
  open: 'Open funds',
  over: 'Over budget',
  short: 'More promised than is left',
  ending: 'Last day to spend coming up',
  unbudgeted: 'No budget for this period',
  closed: 'Closed funds',
  all: 'Every fund',
};

export const fundQuerySchema = z.strictObject({
  q: searchSchema,
  type: z.string().max(40).default(''),
  show: z.enum(fundShows).default('open'),
  /** The period the figures are for: the one today falls in, or the latest, when left out. */
  period: idSchema.optional(),
  page: pageSchema,
});

export type FundQuery = z.input<typeof fundQuerySchema>;

/** The figures of every fund the filter found, one for each currency. */
export const currencyFiguresSchema = figuresSchema.extend({
  currency: currencySchema,
  undatedMinor: z.int(),
  receivedMinor: z.int(),
  /** Added up over the funds that have a figure from the accounts. Null when none has. */
  left: leftSchema
    .pick({ leftMinor: true, promisedMinor: true, afterMinor: true })
    .extend({ funds: z.int(), without: z.int() })
    .nullable(),
});

export type CurrencyFigures = z.infer<typeof currencyFiguresSchema>;

/** By name. */
export const fundListSchema = z.object({
  period: periodSchema.nullable(),
  funds: z.array(fundRowSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
  totals: z.array(currencyFiguresSchema),
});

export type FundList = z.infer<typeof fundListSchema>;

/** A fund, with its figures over its whole life. */
export const fundSchema = fundRowSchema.extend({
  description: z.string(),
  restriction: z.string(),
  donor: named.nullable(),
  uses: z.array(z.enum(fundUses)),
  programmes: z.array(z.object({ id: idSchema, title: z.string() })),
  spendFrom: dateSchema.nullable(),
  keepsCapital: z.boolean(),
  giftsToCapital: z.boolean(),
  /** The days that changed, the earliest first: each is the first day of the opposite answer. */
  giftsToCapitalChangedOn: z.array(dateSchema),
  askDonor: z.boolean(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Fund = z.infer<typeof fundSchema>;

/** What a fund can be set up with: the organisation's open types and its programmes. */
export const fundChoicesSchema = z.object({
  types: z.array(fundTypeSchema),
  programmes: z.array(z.object({ id: idSchema, title: z.string() })),
  currencies: z.array(currencySchema),
});

export type FundChoices = z.infer<typeof fundChoicesSchema>;

/** What came in for a fund, what it spent and what it still has to pay in one month. */
export const fundMonthSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  receivedMinor: z.int(),
  spentMinor: z.int(),
  promisedMinor: z.int(),
});

export type FundMonth = z.infer<typeof fundMonthSchema>;

/** Every month from the first to the last with any figure, or of the period asked for. */
export const fundMonthsSchema = z.object({
  currency: currencySchema,
  budgetMinor: z.int().nullable(),
  months: z.array(fundMonthSchema),
});

export type FundMonths = z.infer<typeof fundMonthsSchema>;

export const periodQuerySchema = z.strictObject({ period: idSchema.optional() });

export type PeriodQuery = z.infer<typeof periodQuerySchema>;
