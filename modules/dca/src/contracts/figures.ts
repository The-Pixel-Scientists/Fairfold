// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a project's money stands, worked out from its rows each time and
// never stored (ADR 0041). Pure functions, so the server and the tests
// work out the same figures. The customer's accounts stay the book of
// record: these are the figures people here plan and check by.

import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

/**
 * A budget, what has been spent, what is agreed under contracts and not yet
 * paid, and what is left after both: below zero when it is over, and null
 * with no budget to compare with.
 */
export const projectFiguresSchema = z.object({
  budgetMinor: z.int().nullable(),
  spentMinor: z.int(),
  promisedMinor: z.int(),
  leftMinor: z.int().nullable(),
});

export type ProjectFigures = z.infer<typeof projectFiguresSchema>;

export const currencyTotalsSchema = projectFiguresSchema.extend({
  currency: currencySchema,
  projects: z.int(),
});

export type CurrencyTotals = z.infer<typeof currencyTotalsSchema>;

/** One amount of a project, by the category it is for. `on` is null for money agreed with no date. */
export interface ProjectFlow {
  readonly category: string;
  readonly amountMinor: number;
  readonly state: 'spent' | 'promised';
  readonly on: string | null;
}

export interface BudgetPart {
  readonly category: string;
  readonly amountMinor: number;
}

const sum = (rows: readonly { readonly amountMinor: number }[]) =>
  rows.reduce((total, row) => total + row.amountMinor, 0);

export function projectFigures(
  budget: readonly BudgetPart[],
  flows: readonly ProjectFlow[],
): ProjectFigures {
  const budgetMinor = budget.length === 0 ? null : sum(budget);
  const spentMinor = sum(flows.filter((flow) => flow.state === 'spent'));
  const promisedMinor = sum(flows.filter((flow) => flow.state === 'promised'));
  return {
    budgetMinor,
    spentMinor,
    promisedMinor,
    leftMinor: budgetMinor === null ? null : budgetMinor - spentMinor - promisedMinor,
  };
}

/** The same for each category that has a budget or any money, in the order given. */
export function byCategory(
  budget: readonly BudgetPart[],
  flows: readonly ProjectFlow[],
  order: readonly string[],
): { category: string; figures: ProjectFigures }[] {
  const found = new Set([...budget, ...flows].map((row) => row.category));
  const known = order.filter((category) => found.has(category));
  return [...known, ...[...found].filter((category) => !order.includes(category))].map(
    (category) => ({
      category,
      figures: projectFigures(
        budget.filter((row) => row.category === category),
        flows.filter((flow) => flow.category === category),
      ),
    }),
  );
}

/** What was spent and what falls due in each month from the first to the last, with none left out. */
export function projectMonths(
  flows: readonly ProjectFlow[],
): { month: string; spentMinor: number; promisedMinor: number }[] {
  const dated = flows.flatMap((flow) =>
    flow.on === null ? [] : [{ ...flow, month: flow.on.slice(0, 7) }],
  );
  const order = dated.map((flow) => flow.month).toSorted();
  const [first, last] = [order[0], order.at(-1)];
  if (first === undefined || last === undefined) return [];
  const months: { month: string; spentMinor: number; promisedMinor: number }[] = [];
  for (let month = first; month <= last; month = monthAfter(month)) {
    const own = dated.filter((flow) => flow.month === month);
    months.push({
      month,
      spentMinor: sum(own.filter((flow) => flow.state === 'spent')),
      promisedMinor: sum(own.filter((flow) => flow.state === 'promised')),
    });
  }
  return months;
}

export function monthAfter(month: string): string {
  const [year = 0, number = 1] = month.split('-').map(Number);
  return number === 12
    ? `${String(year + 1)}-01`
    : `${String(year)}-${String(number + 1).padStart(2, '0')}`;
}
