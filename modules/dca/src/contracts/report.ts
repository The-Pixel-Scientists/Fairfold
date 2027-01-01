// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The report on charitable activities for a financial year: what each
// activity cost, split into work the charity did itself, the grants it made
// and its share of support costs. Those are the three parts the charities
// SORP asks a charity reporting by activity to show in the note to its
// accounts. The figures come from the projects, contracts and awards kept
// here, so they help whoever prepares the accounts and never replace the
// accounts themselves (ADR 0041).
//
// Direct work counts a cost on the day it was spent, and a contract's
// payment on the day it was paid, or was due where that day has come and it
// has not been paid. A grant counts whole in the year it was awarded, at
// what it is worth now.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema, splitMinor } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { dcaMessages } from './messages.ts';
import { amount, choice, dateSchema, day, line, timestampSchema } from './schemas.ts';

export const sharedBases = ['all', 'direct', 'grants', 'even'] as const;

export type SharedBasis = (typeof sharedBases)[number];

export const sharedBasisLabels: Readonly<Record<SharedBasis, string>> = {
  all: 'By what each activity costs in all',
  direct: 'By what each spends on its own work',
  grants: 'By what each awards in grants',
  even: 'In equal parts',
};

export const reportFiguresSchema = z.object({
  directMinor: z.int(),
  institutionsMinor: z.int(),
  individualsMinor: z.int(),
  supportMinor: z.int(),
  totalMinor: z.int(),
});

export type ReportFigures = z.infer<typeof reportFiguresSchema>;

/** Money of one activity in the year. A null activity has not been placed in one yet. */
export interface ReportAmount {
  readonly activity: string | null;
  readonly part: 'direct' | 'institutions' | 'individuals' | 'support';
  readonly amountMinor: number;
}

export interface SharedCostFacts {
  readonly amountMinor: number;
  readonly basis: SharedBasis;
}

const nothing = (): Omit<ReportFigures, 'totalMinor'> => ({
  directMinor: 0,
  institutionsMinor: 0,
  individualsMinor: 0,
  supportMinor: 0,
});

/**
 * Each activity's figures, and what no activity could take a share of. A
 * shared cost goes only to activities with something to weigh it by, and
 * its parts add up to the whole to the penny.
 */
export function reportFigures(
  amounts: readonly ReportAmount[],
  shared: readonly SharedCostFacts[],
): { activities: Map<string | null, ReportFigures>; unsharedMinor: number } {
  const found = new Map<string | null, ReturnType<typeof nothing>>();
  for (const { activity, part, amountMinor } of amounts) {
    const own = found.get(activity) ?? nothing();
    own[`${part}Minor`] += amountMinor;
    found.set(activity, own);
  }
  // Weighed by what each cost before any share, so the order of the shared costs does not matter.
  const weighed = [...found].map(([activity, own]) => ({
    activity,
    direct: own.directMinor,
    grants: own.institutionsMinor + own.individualsMinor,
  }));
  let unsharedMinor = 0;
  for (const { amountMinor, basis } of shared) {
    const parts = weighed
      .map((row) => ({
        activity: row.activity,
        of:
          basis === 'direct'
            ? row.direct
            : basis === 'grants'
              ? row.grants
              : basis === 'even'
                ? Number(row.direct + row.grants > 0)
                : row.direct + row.grants,
      }))
      .filter((part) => part.of > 0);
    if (parts.length === 0) {
      unsharedMinor += amountMinor;
      continue;
    }
    const split = splitMinor(
      amountMinor,
      parts.map((part) => part.of),
    );
    parts.forEach(({ activity }, index) => {
      const own = found.get(activity) ?? nothing();
      own.supportMinor += split[index] ?? 0;
      found.set(activity, own);
    });
  }
  return {
    activities: new Map([...found].map(([activity, own]) => [activity, withTotal(own)])),
    unsharedMinor,
  };
}

const withTotal = (own: Omit<ReportFigures, 'totalMinor'>): ReportFigures => ({
  ...own,
  totalMinor: own.directMinor + own.institutionsMinor + own.individualsMinor + own.supportMinor,
});

export function sumFigures(rows: readonly ReportFigures[]): ReportFigures {
  const total = nothing();
  for (const row of rows) {
    total.directMinor += row.directMinor;
    total.institutionsMinor += row.institutionsMinor;
    total.individualsMinor += row.individualsMinor;
    total.supportMinor += row.supportMinor;
  }
  return withTotal(total);
}

export interface FinancialYear {
  readonly startsOn: string;
  readonly endsOn: string;
}

/** The financial year a day falls in, for one that starts on the first of `startMonth`. */
export function financialYearOf(day: string, startMonth: number): FinancialYear {
  const [year = 0, month = 1] = day.split('-').map(Number);
  return yearFrom(month >= startMonth ? year : year - 1, startMonth);
}

export function yearFrom(year: number, startMonth: number): FinancialYear {
  const pad = (value: number) => String(value).padStart(2, '0');
  // The day before the same month a year later.
  const last = new Date(Date.UTC(year + 1, startMonth - 1, 0)).toISOString().slice(0, 10);
  return { startsOn: `${String(year)}-${pad(startMonth)}-01`, endsOn: last };
}

/** The year before one of these. */
export const yearBefore = ({ startsOn }: FinancialYear): FinancialYear =>
  yearFrom(Number(startsOn.slice(0, 4)) - 1, Number(startsOn.slice(5, 7)));

export const yearSchema = z.object({ startsOn: dateSchema, endsOn: dateSchema });

export const reportQuerySchema = z.strictObject({
  /** The first day of the financial year. The one today falls in when left out. */
  year: dateSchema.optional(),
});

export type ReportQuery = z.input<typeof reportQuerySchema>;

export const sharedCostSchema = z.object({
  id: idSchema,
  name: z.string(),
  amountMinor: z.int(),
  basis: z.enum(sharedBases),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type SharedCost = z.infer<typeof sharedCostSchema>;

export const activityReportSchema = z.object({
  year: yearSchema,
  before: yearSchema,
  /** The years there is anything to report on, latest first. */
  years: z.array(yearSchema),
  /** The organisation's own currency, which every figure is in. */
  currency: currencySchema,
  activities: z.array(
    z.object({
      key: z.string().nullable(),
      label: z.string(),
      description: z.string(),
      now: reportFiguresSchema,
      before: reportFiguresSchema,
      /** The grants made and the projects with a cost in the year. */
      grants: z.int(),
      projects: z.int(),
    }),
  ),
  totals: z.object({ now: reportFiguresSchema, before: reportFiguresSchema }),
  shared: z.array(sharedCostSchema),
  /** Shared costs with no activity to share them between. */
  unsharedMinor: z.int(),
  /** Work and grants in other currencies, which are in no figure above. */
  leftOut: z.array(
    z.object({ currency: currencySchema, directMinor: z.int(), grantsMinor: z.int() }),
  ),
  /** Help given to grantees beside their money in the year. */
  support: z.object({ times: z.int(), grantees: z.int(), minutes: z.int() }),
  /** What has no charitable activity chosen yet, though it has money in the year. */
  unplaced: z.object({ projects: z.int(), programmes: z.int() }),
});

export type ActivityReport = z.infer<typeof activityReportSchema>;

const sharedFields = {
  name: line(200, dcaMessages.sharedName),
  amountMinor: amount(dcaMessages.amount),
  basis: choice(sharedBases, dcaMessages.sharedBasis),
};

export const sharedCostInputSchema = z.strictObject({
  year: day(dcaMessages.year),
  ...sharedFields,
});

export type SharedCostInput = z.infer<typeof sharedCostInputSchema>;

export const sharedCostChangeSchema = z.strictObject(sharedFields);

export type SharedCostChange = z.infer<typeof sharedCostChangeSchema>;
