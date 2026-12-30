// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Spending over time, as the portal and the console draw it: what had been
// spent by each date a grantee reported, and what the budget planned to be
// spent by the end of each of its periods. A line for a year is planned by
// the year's end; a line for a quarter by the quarter's end.

import type { SpendReport } from './routes.ts';

export interface SpendPoint {
  /** YYYY-MM-DD. */
  date: string;
  /** Pence. */
  value: number;
}

interface PlannedLine {
  year: number;
  quarter: number | null;
  /** What was committed to the line: contracted, or planned while nothing is. */
  committedMinor: number;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** The first day of a line's period. */
export function periodStartOf({ year, quarter }: Pick<PlannedLine, 'year' | 'quarter'>): string {
  return `${String(year)}-${pad(quarter === null ? 1 : (quarter - 1) * 3 + 1)}-01`;
}

/** The last day of a line's period. */
export function periodEndOf({ year, quarter }: Pick<PlannedLine, 'year' | 'quarter'>): string {
  if (quarter === null) return `${String(year)}-12-31`;
  const month = quarter * 3;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year)}-${pad(month)}-${pad(last)}`;
}

/**
 * What a budget was underspent by, in pence and never below nothing: the
 * committed amount of each line with spending recorded whose period ended
 * before `today` (YYYY-MM-DD), less what was spent on it. A period still
 * running is left out, as its spending is not all in yet, so a grant a few
 * months in does not look underspent.
 */
export function endedUnderspend(
  lines: readonly (PlannedLine & { actualMinor: number | null })[],
  today: string,
): number {
  let committed = 0;
  let spent = 0;
  for (const line of lines) {
    if (line.actualMinor === null || periodEndOf(line) >= today) continue;
    committed += line.committedMinor;
    spent += line.actualMinor;
  }
  return Math.max(0, committed - spent);
}

/** What had been spent by each date reported, earliest first. */
export function spentSeries(reports: readonly SpendReport[]): SpendPoint[] {
  return [...reports]
    .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd))
    .map((report) => ({ date: report.periodEnd, value: report.actualMinor }));
}

/**
 * What the budget planned to have spent by the end of each of its periods,
 * from nothing at the start of the first. Empty for a budget with no lines.
 */
export function plannedSeries(lines: readonly PlannedLine[]): SpendPoint[] {
  if (lines.length === 0) return [];
  const byEnd = new Map<string, number>();
  for (const line of lines) {
    const end = periodEndOf(line);
    byEnd.set(end, (byEnd.get(end) ?? 0) + line.committedMinor);
  }
  const [first = ''] = lines.map(periodStartOf).sort();
  let total = 0;
  return [
    { date: first, value: 0 },
    ...[...byEnd.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, value]) => {
        total += value;
        return { date, value: total };
      }),
  ];
}

/**
 * The plan over the days the work runs. A grant that starts or ends part of
 * the way through a period spends that period's money in the part it has, so
 * nothing was planned before it starts, and all of it by the day it ends. A
 * grant's rating and its spending charts are both held against this.
 */
export function planWithin(
  plan: readonly SpendPoint[],
  startsOn: string | null,
  endsOn: string | null,
): readonly SpendPoint[] {
  const first = plan[0];
  const last = plan.at(-1);
  if (first === undefined || last === undefined) return plan;
  const from = startsOn !== null && startsOn > first.date ? startsOn : first.date;
  const to = endsOn !== null && endsOn < last.date ? endsOn : last.date;
  // Dates that leave the budget no days at all say nothing about when it is spent.
  if (from >= to) return plan;
  return [
    { date: from, value: 0 },
    ...plan.filter(({ date }) => date > from && date < to),
    { date: to, value: last.value },
  ];
}
