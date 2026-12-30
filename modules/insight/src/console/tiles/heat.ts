// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A report with two groups read as a heat map: one group down the side, the
// other along the top, and a figure where they meet.

import type { HeatCell, HeatColumn, HeatRow, HeatScale } from '@pixel-scientists/ui';

import { groupOf, periodsBetween } from '../../contracts/index.ts';
import type { ReportFigures } from '../../contracts/index.ts';
import { groupWords, isMinorUnits, periodShort, periodWords } from '../format.ts';
import {
  chartMeasureAt,
  currencyColumn,
  groupCell,
  sharedCurrencyAt,
  showMeasure,
} from '../reports/ReportResult.tsx';
import type { Cell, Drawn } from '../reports/ReportResult.tsx';

/** The most columns that still read as a picture, and the most rows. */
export const MAX_HEAT_COLUMNS = 24;
export const MAX_HEAT_ROWS = 40;
/** The longest run of whole numbers, such as scores of 1 to 5, that has its missing ones filled in. */
const LONGEST_SCALE = 12;

export interface Heat {
  rowsAre: string;
  columnsAre: string;
  columns: HeatColumn[];
  rows: HeatRow[];
  scale: HeatScale;
  words: { low: string; high: string };
  /** Many short headings, such as months. */
  compact: boolean;
  /** How many rows and columns there are, where the map leaves some out. */
  allRows: number;
  allColumns: number;
}

const keyOf = (value: Cell): string => JSON.stringify(value);

/**
 * The heat map of a report with two groups besides a currency. Null where it
 * cannot be read as one: amounts in more than one currency, which one scale
 * of colour cannot hold, or too many columns.
 */
export function heatOf(report: Drawn, result: ReportFigures): Heat | null {
  if (report.kind !== 'warehouse') return null;
  const currencyAt = currencyColumn(report, result);
  if (currencyAt >= 0 && sharedCurrencyAt(report, result) < 0) return null;
  const measureAt = chartMeasureAt(report, result);
  const groups = result.columns.flatMap(({ role, itemId }, at) =>
    role === 'group' && at !== currencyAt
      ? [{ at, itemId, group: report.groupBy[itemId] ?? '' }]
      : [],
  );
  const [first, second] = groups;
  if (groups.length !== 2 || first === undefined || second === undefined || measureAt < 0)
    return null;
  const measure = report.measures[result.columns[measureAt]?.itemId ?? ''] ?? 'count';

  const cells = new Map<string, readonly Cell[]>();
  for (const row of result.rows) {
    cells.set(`${keyOf(row[first.at] ?? null)} ${keyOf(row[second.at] ?? null)}`, row);
  }
  const numberAt = (row: readonly Cell[] | undefined): number => {
    const value = row?.[measureAt];
    return typeof value === 'number' ? value : 0;
  };

  /** A group's values: time and scores in their own order, the rest largest first, "Not set" last. */
  const valuesOf = ({ at, itemId, group }: typeof first): Cell[] => {
    const totals = new Map<Cell, number>();
    for (const row of result.rows) {
      const value = row[at] ?? null;
      totals.set(value, (totals.get(value) ?? 0) + numberAt(row));
    }
    const found = [...totals.keys()].filter((value) => value !== null);
    const { bucket } = groupOf(group);
    const missing: Cell[] = totals.has(null) ? [null] : [];
    if (bucket !== null) {
      const periods = found.filter((value) => typeof value === 'string');
      return [...periodsBetween(periods, bucket, 1000), ...missing];
    }
    if (found.every((value) => typeof value === 'number')) {
      const least = Math.min(...found);
      const most = Math.max(...found);
      const run = most - least + 1;
      const filled =
        found.every(Number.isInteger) && run <= LONGEST_SCALE
          ? Array.from({ length: found.length === 0 ? 0 : run }, (_, step) => least + step)
          : found.toSorted((a, b) => a - b);
      return [...filled, ...missing];
    }
    // Names that start with a year, such as budget periods, read in the order of the years.
    const nameOf = (value: Cell) => groupCell(report, result, itemId, value);
    if (found.every((value) => /^\d{4}\b/.test(nameOf(value)))) {
      return [...found.toSorted((a, b) => nameOf(a).localeCompare(nameOf(b), 'en')), ...missing];
    }
    return [...found.toSorted((a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0)), ...missing];
  };

  const [firstValues, secondValues] = [valuesOf(first), valuesOf(second)];
  const timeFirst = groupOf(first.group).bucket !== null;
  const timeSecond = groupOf(second.group).bucket !== null;
  // Time runs along the top. Otherwise the longer list goes down the side.
  const turn = timeFirst !== timeSecond ? timeFirst : firstValues.length < secondValues.length;
  // Two scores keep the order the report has them in, so likelihood stays down the side.
  const scores = [...firstValues, ...secondValues].every((value) => typeof value !== 'string');
  const [down, along, downValues, alongValues] =
    turn && !(scores && !timeFirst)
      ? [second, first, secondValues, firstValues]
      : [first, second, firstValues, secondValues];
  const { bucket } = groupOf(along.group);
  if (bucket === null && alongValues.length > MAX_HEAT_COLUMNS) return null;

  // Over time the latest are the ones that matter.
  const columnValues = alongValues.slice(-MAX_HEAT_COLUMNS);
  const rowValues = downValues.slice(0, MAX_HEAT_ROWS);
  const read = (row: Cell, column: Cell) => {
    const [a, b] = down === first ? [row, column] : [column, row];
    return cells.get(`${keyOf(a)} ${keyOf(b)}`);
  };
  const cellOf = (row: Cell, column: Cell): HeatCell => {
    const found = read(row, column);
    const value = found?.[measureAt] ?? null;
    if (typeof value === 'number' && value !== 0) {
      return {
        value,
        text: showMeasure(value, measure, currencyAt < 0 ? undefined : found?.[currencyAt]),
      };
    }
    // A square with nothing in it has no colour. One whose figure is held back says so.
    return found !== undefined && value === null
      ? { value: null, text: '–', name: 'No figure' }
      : { value: null, text: '0' };
  };
  const rows = rowValues.map((value) => ({
    key: keyOf(value),
    label: groupCell(report, result, down.itemId, value),
    cells: columnValues.map((column) => cellOf(value, column)),
  }));
  const most = Math.max(...rows.flatMap((row) => row.cells.map((cell) => cell.value ?? 0)), 0);
  return {
    rowsAre: groupWords(down.group),
    columnsAre: groupWords(along.group),
    columns: columnValues.map((value) => ({
      key: keyOf(value),
      ...(bucket === 'month' && typeof value === 'string' ? { detail: value.slice(0, 4) } : {}),
      label:
        bucket !== null && typeof value === 'string'
          ? bucket === 'month'
            ? periodWords(value, bucket).slice(0, 3)
            : periodShort(value, bucket)
          : typeof value === 'number'
            ? `${groupWords(along.group)} ${groupCell(report, result, along.itemId, value)}`
            : groupCell(report, result, along.itemId, value),
    })),
    rows,
    // Counts of one or two are not the darkest colour just for being the most there are.
    scale: { kind: 'one', min: 0, max: isMinorUnits(measure) ? most : Math.max(most, 7) },
    words: measure === 'count' ? { low: 'Fewer', high: 'More' } : { low: 'Less', high: 'More' },
    compact: bucket !== null && !isMinorUnits(measure),
    allRows: downValues.length,
    allColumns: alongValues.length,
  };
}
