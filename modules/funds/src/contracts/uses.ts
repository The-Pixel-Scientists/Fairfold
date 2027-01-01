// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Uses: what draws on the funds. An award draws on one fund or several, each
// for an amount, and every payment of it is shared out in the same
// proportions unless that payment is given funds of its own.
//
// A use that breaks something a fund is limited to is a warning and never a
// block: a person decides, says why, and both stay on the record. The
// service checks only what it can know. The donor's own words are shown
// beside the checks for a person to read.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { fundUses } from './funds.ts';
import { fundsMessages, says } from './messages.ts';
import {
  amount,
  dateSchema,
  pageSchema,
  paragraphs,
  searchSchema,
  timestampSchema,
} from './schemas.ts';

export const USES_PAGE_SIZE = 25;
export const MAX_SPLIT = 20;

/** What a check can find. */
export const useWarnings = [
  'before_start',
  'after_end',
  'other_programme',
  'other_use',
  'over_budget',
  'no_budget',
  'over_left',
  'donor_declined',
  'donor_not_asked',
] as const;

export type UseWarning = (typeof useWarnings)[number];

export const useWarningLabels: Readonly<Record<UseWarning, string>> = {
  before_start: 'Some of it is paid before the first day this fund may be spent.',
  after_end: 'Some of it is paid after the last day this fund may be spent.',
  other_programme: 'This fund is for other programmes.',
  other_use: 'This fund is not for this kind of spending.',
  over_budget: "It takes the fund over its budget for the period it's paid in.",
  no_budget: 'The fund has no budget for the period it is paid in.',
  over_left: 'More would be promised from this fund than is left in it to spend.',
  donor_declined: "The fund's donor would rather it did not pay for this.",
  donor_not_asked:
    "The fund's donor is asked about each award, and nothing is recorded for this one.",
};

const share = z.strictObject({
  fundId: idSchema,
  amountMinor: amount(fundsMessages.amount),
});

/** Which funds an award or a payment draws on, whole: what is left out is taken away. */
export const useInputSchema = z.strictObject({
  funds: z
    .array(share)
    .max(MAX_SPLIT, says(fundsMessages.fundLimit))
    .refine(
      (funds) => new Set(funds.map((fund) => fund.fundId)).size === funds.length,
      says(fundsMessages.fundOnce),
    ),
  /** Why it goes ahead in spite of a warning. Needed only where there is one. */
  reason: paragraphs(1000),
});

export type UseInput = z.infer<typeof useInputSchema>;

/** One fund's part of a use. */
export const useShareSchema = z.object({
  fundId: idSchema,
  fundName: z.string(),
  amountMinor: z.int(),
  /** The checks that found something when it was saved. */
  warnings: z.array(z.enum(useWarnings)),
  reason: z.string(),
});

export type UseShare = z.infer<typeof useShareSchema>;

/**
 * Whether the funds cover the use: `none` has no fund, `short` has funds for
 * part of it, `over` has funds for more than it, as when an award has been
 * lowered since, and `matched` adds up.
 */
export const useStates = ['none', 'short', 'over', 'matched'] as const;

export type UseState = (typeof useStates)[number];

export const useStateLabels: Readonly<Record<UseState, string>> = {
  none: 'No fund',
  short: 'Partly funded',
  over: 'Adds up to too much',
  matched: 'Funded',
};

export const useSchema = z.object({
  id: idSchema,
  /** Who the money is for, such as the organisation awarded a grant. */
  name: z.string(),
  use: z.enum(fundUses),
  programme: z.object({ id: idSchema, title: z.string() }).nullable(),
  /** Where the record is in the console. */
  path: z.string(),
  currency: currencySchema,
  amountMinor: z.int(),
  allocatedMinor: z.int(),
  state: z.enum(useStates),
  closed: z.boolean(),
  funds: z.array(useShareSchema),
});

export type Use = z.infer<typeof useSchema>;

export const useShows = ['attention', 'all', 'none', 'short', 'over', 'matched', 'warned'] as const;

export type UseShow = (typeof useShows)[number];

export const useShowLabels: Readonly<Record<UseShow, string>> = {
  attention: 'Funds to put right',
  all: 'Every award and project',
  none: 'No fund',
  short: 'Partly funded',
  over: 'Adds up to too much',
  matched: 'Funded',
  warned: 'Went ahead in spite of a warning',
};

export const useQuerySchema = z.strictObject({
  q: searchSchema,
  show: z.enum(useShows).default('attention'),
  fund: idSchema.optional(),
  /** Only this award or project: none, when Fund Accounting does not know of it yet. */
  use: idSchema.optional(),
  page: pageSchema,
});

export type UseQuery = z.input<typeof useQuerySchema>;

/** Largest first. */
export const useListSchema = z.object({
  uses: z.array(useSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
});

export type UseList = z.infer<typeof useListSchema>;

/** One payment of a use, and the funds it draws on. */
export const usePaymentSchema = z.object({
  id: idSchema,
  /** The day it was paid, came back or is due. */
  on: dateSchema,
  amountMinor: z.int(),
  state: z.enum(['spent', 'promised', 'returned']),
  /** Whether it was given funds of its own, and not its award's. */
  own: z.boolean(),
  /** When those were last chosen; the start of 1970 where it has none of its own. */
  updatedAt: timestampSchema,
  funds: z.array(useShareSchema),
});

export type UsePayment = z.infer<typeof usePaymentSchema>;

export const useDetailSchema = useSchema.extend({
  /** Awarded with no payment date yet. */
  undatedMinor: z.int(),
  /** When its own funds were last chosen; the start of 1970 where it has none. */
  updatedAt: timestampSchema,
  payments: z.array(usePaymentSchema),
});

export type UseDetail = z.infer<typeof useDetailSchema>;

/** What the checks find in a split that is not saved yet, by fund. */
export const useCheckSchema = z.object({
  funds: z.array(z.object({ fundId: idSchema, warnings: z.array(z.enum(useWarnings)) })),
});

export type UseCheck = z.infer<typeof useCheckSchema>;

export const FUND_USES_PAGE_SIZE = 25;

/** What one fund pays for, largest first. */
export const fundUseListSchema = z.object({
  currency: currencySchema,
  uses: z.array(
    useSchema
      .pick({ id: true, name: true, programme: true, path: true, use: true, closed: true })
      .extend({
        allocatedMinor: z.int(),
        spentMinor: z.int(),
        promisedMinor: z.int(),
        warnings: z.array(z.enum(useWarnings)),
        reason: z.string(),
      }),
  ),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
});

export type FundUseList = z.infer<typeof fundUseListSchema>;

export const fundUseQuerySchema = z.strictObject({ page: pageSchema });
