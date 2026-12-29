// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A report read as a headline figure: its one number, or the number for the
// latest period that is over and how it moved from the one before.

import { formatNumber, isCurrency } from '@pixel-scientists/domain/platform';

import { groupOf, periodIsOver } from '../../contracts/index.ts';
import type { ReportFigures } from '../../contracts/index.ts';
import { isMinorUnits, periodShort, periodWords } from '../format.ts';
import { chartMeasureAt, currencyColumn, scaleOf, showMeasure } from '../reports/ReportResult.tsx';
import type { Cell, Drawn } from '../reports/ReportResult.tsx';

export interface Headline {
  /** The figure as a person reads it, such as "£12,500". */
  text: string;
  /** The figure in the units it is shown in, to rate against a target. Null where it is not a number. */
  value: number | null;
  /** The period it is for, such as "November 2026". */
  period?: string;
  /** Set where that period is not over yet. */
  soFar?: true;
  /** How it moved, such as "Up 3 from October 2026". */
  change?: string;
  /** The periods up to it, oldest first, for the small chart. */
  trend?: readonly TrendPoint[];
}

export interface TrendPoint {
  words: string;
  short: string;
  value: number;
  /** The one the headline is about. */
  current?: true;
}

/** The most columns the small chart under a headline draws. */
const TREND = 13;

/** The headline of a report with no groups, or grouped by one period of time: one for each currency. */
export function headlinesOf(report: Drawn, result: ReportFigures, month: string): Headline[] {
  if (report.kind !== 'warehouse') return [];
  const measureAt = chartMeasureAt(report, result);
  const measure = report.measures[result.columns[measureAt]?.itemId ?? ''] ?? 'count';
  const currencyAt = currencyColumn(report, result);
  const timeAt = result.columns.findIndex(
    ({ role, itemId }) => role === 'group' && groupOf(report.groupBy[itemId] ?? '').bucket !== null,
  );
  const { bucket } = groupOf(report.groupBy[result.columns[timeAt]?.itemId ?? ''] ?? '');

  const headline = (cells: readonly Cell[]) => {
    const cell = cells[measureAt] ?? null;
    const currency = currencyAt < 0 ? undefined : cells[currencyAt];
    return {
      text: cell === null ? 'None' : showMeasure(cell, measure, currency),
      value:
        typeof cell !== 'number' ? null : isMinorUnits(measure) ? cell / scaleOf(currency) : cell,
    };
  };

  // Case Management holds back a number small enough to point at somebody, so a total of what is
  // left can move when nothing did. It is shown without a comparison.
  const partial = report.source === 'case_month';
  const currencies = currencyAt < 0 ? [null] : [...new Set(result.rows.map((c) => c[currencyAt]))];
  return currencies.flatMap((currency) => {
    const rows =
      currencyAt < 0 ? result.rows : result.rows.filter((cells) => cells[currencyAt] === currency);
    if (bucket === null) return rows.slice(0, 1).map(headline);
    const timed = rows.flatMap((cells) => {
      const period = cells[timeAt];
      return typeof period === 'string' ? [{ period, cells }] : [];
    });
    // The latest period that is over says how things went. One still running
    // looks like a fall until its last day, so it is only used where there is no other.
    const over = timed.findLastIndex(({ period }) => periodIsOver(period, bucket, month));
    const at = over < 0 ? timed.length - 1 : over;
    const now = timed[at];
    if (now === undefined) return [];
    const before = over < 0 ? undefined : timed[at - 1];
    const shown = headline(now.cells);
    const last = before === undefined || partial ? null : headline(before.cells).value;
    return [
      {
        ...shown,
        ...(shown.value === null ? { text: 'No figure' } : {}),
        period: periodWords(now.period, bucket),
        ...(over < 0 ? { soFar: true as const } : {}),
        ...(before === undefined || last === null || shown.value === null
          ? {}
          : {
              change: movement(shown.value - last, periodWords(before.period, bucket), (by) =>
                isMinorUnits(measure)
                  ? showMeasure(
                      Math.round(by * scaleOf(now.cells[currencyAt])),
                      measure,
                      now.cells[currencyAt],
                    )
                  : formatNumber(by),
              ),
            }),
        ...(partial
          ? {}
          : {
              trend: timed
                .slice(Math.max(0, at + 1 - TREND), at + 1)
                .map(({ period, cells }, index, all) => {
                  const { text, value } = headline(cells);
                  return {
                    words: `${periodWords(period, bucket)}: ${value === null ? 'No figure' : text}`,
                    short: periodShort(period, bucket),
                    value: value ?? 0,
                    ...(index === all.length - 1 ? { current: true as const } : {}),
                  };
                }),
            }),
      },
    ];
  });
}

function movement(by: number, before: string, words: (by: number) => string): string {
  // Decimal places can leave a difference too small to say.
  const rounded = Math.round(by * 100) / 100;
  if (rounded === 0) return `The same as ${before}`;
  return `${rounded > 0 ? 'Up' : 'Down'} ${words(Math.abs(rounded))} from ${before}`;
}

/** A target in the units of the figure it is for: "£50,000" or "12". */
export function targetWords(report: Drawn, result: ReportFigures, value: number): string {
  if (report.kind !== 'warehouse') return formatNumber(value);
  const measureAt = chartMeasureAt(report, result);
  const measure = report.measures[result.columns[measureAt]?.itemId ?? ''] ?? 'count';
  if (!isMinorUnits(measure)) return formatNumber(value);
  const currency = result.rows[0]?.[currencyColumn(report, result)];
  return typeof currency === 'string' && isCurrency(currency)
    ? showMeasure(Math.round(value * scaleOf(currency)), measure, currency)
    : formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
