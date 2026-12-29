// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a dashboard's tile draws a report, and the target a headline figure
// can be rated against (ADR 0140). What a report can be drawn as follows from
// its groups alone, so the same rule holds in the form, on the server and on
// the page.

import { z } from 'zod';

import { groupOf } from './definitions.ts';
import type { ReportDefinitionInput } from './definitions.ts';

/** `bar` draws bars, or columns over time where the report is grouped by a period alone. */
export const dashboardCharts = ['figure', 'bar', 'heat', 'table'] as const;

export type DashboardChart = (typeof dashboardCharts)[number];

/**
 * The ways a report can be drawn. A headline figure needs a report with no
 * groups, or grouped by one period of time alone. A heat map needs exactly
 * two groups. A currency beside them does not count, since it only keeps
 * money apart.
 */
export function chartsFor({
  kind,
  groupBy,
}: Pick<ReportDefinitionInput, 'kind' | 'groupBy'>): DashboardChart[] {
  if (kind !== 'warehouse') return [];
  const groups = Object.values(groupBy as Record<string, string>).filter(
    (group) => group !== 'currency',
  );
  const [only] = groups;
  const overTime = groups.length === 1 && only !== undefined && groupOf(only).bucket !== null;
  return dashboardCharts.filter((chart) => {
    if (chart === 'figure') return groups.length === 0 || overTime;
    if (chart === 'bar') return Object.keys(groupBy).length > 0;
    if (chart === 'heat') return groups.length === 2;
    return true;
  });
}

/** Whether more is better, as with money raised, or less is, as with reports overdue. */
export const targetDirections = ['higher', 'lower'] as const;

export type TargetDirection = (typeof targetDirections)[number];

/** The largest target, which a database number with two decimal places can hold. */
const MOST = 1_000_000_000_000;

/** What a headline figure should reach, in the units it is shown in: pounds, not pence. */
export const targetSchema = z.strictObject({
  value: z.number().min(0).max(MOST).multipleOf(0.01),
  better: z.enum(targetDirections),
  /** How far off the target still counts as close, as a percentage of it. */
  within: z.int().min(0).max(100),
});

export type Target = z.infer<typeof targetSchema>;

export const targetRatings = ['green', 'amber', 'red'] as const;

export type TargetRating = (typeof targetRatings)[number];

/** How a figure stands against its target: met, close to it, or missed. */
export function rateAgainst(figure: number, { value, better, within }: Target): TargetRating {
  const slack = (value * within) / 100;
  if (better === 'higher') {
    return figure >= value ? 'green' : figure >= value - slack ? 'amber' : 'red';
  }
  return figure <= value ? 'green' : figure <= value + slack ? 'amber' : 'red';
}
