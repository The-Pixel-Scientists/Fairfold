// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Working a warehouse report's figures out: its rows filtered, grouped and
// counted or added up. A saved report's run and a ready-made dashboard's
// tiles both come here, so the same question always gets the same answer.
// Nothing here stores a figure or decides who may read one.

import { todayIn } from '@pixel-scientists/domain/platform';
import { warehouseTables, type WarehouseTableName } from '@pixel-scientists/domain/warehouse';

import {
  dateOfFilterDay,
  filterDayOf,
  groupOf,
  MAX_REPORT_ROWS,
  namesRecords,
  periodsBetween,
  timeColumnTypes,
  type ReportDefinitionInput,
  type ReportFigures,
} from '../contracts/index.ts';
import type { InsightDependencies, Reader, Tx, WarehouseRead, WarehouseRow } from './context.ts';
import { namesOf } from './names.ts';
import { calendar } from './schedules.ts';
import { bucketOf, dayOf } from './time-groups.ts';

type Value = string | number | boolean | null;

/** How `a` sorts against `b`, or null where either is missing. Numbers sort as numbers, the rest as text. */
function rank(a: Value, b: Value): number | null {
  if (a === null || b === null) return null;
  if (typeof a === 'number' && typeof b !== 'boolean' && Number.isFinite(Number(b))) {
    return Math.sign(a - Number(b));
  }
  const [x, y] = [String(a), String(b)];
  return x === y ? 0 : x < y ? -1 : 1;
}

/** A whole date. A time compared with one is compared by its day. */
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type Filter = { field: string; operator: string; value: Value };

function passes(value: Value, { operator, value: expected }: Filter): boolean {
  const order = rank(value, expected);
  switch (operator) {
    case 'eq':
      return value === null || expected === null ? value === expected : order === 0;
    case 'ne':
      return value === null || expected === null ? value !== expected : order !== 0;
    case 'lt':
      return order !== null && order < 0;
    case 'lte':
      return order !== null && order <= 0;
    case 'gt':
      return order !== null && order > 0;
    case 'gte':
      return order !== null && order >= 0;
    case 'is_null':
      return value === null;
    default:
      return value !== null;
  }
}

const cell = (row: WarehouseRow, column: string): Value => row[column] ?? null;

/** A measure over a group's rows: `count`, or a function over one column's values that are present. */
function measureOf(spec: string, rows: readonly WarehouseRow[]): Value {
  if (spec === 'count') return rows.length;
  const [fn, column = ''] = spec.split('.');
  const values = rows.map((row) => cell(row, column)).filter((value) => value !== null);
  if (fn === 'min' || fn === 'max') {
    const sign = fn === 'min' ? -1 : 1;
    return values.reduce<Value>(
      (best, value) => (best === null || sign * (rank(value, best) ?? 0) > 0 ? value : best),
      null,
    );
  }
  const numbers = values.filter((value) => typeof value === 'number');
  if (numbers.length === 0) return null;
  const total = numbers.reduce((sum, value) => sum + value, 0);
  // A figure with decimal places has at most 2, so a sum of them is rounded back to 2.
  if (fn === 'sum') return Number.isInteger(total) ? total : Math.round(total * 100) / 100;
  return Math.round((total / numbers.length) * 100) / 100;
}

/** Groups sort by their values, absent ones first. */
function byGroup(a: readonly Value[], b: readonly Value[]): number {
  for (const [index, left] of a.entries()) {
    const right = b[index] ?? null;
    const order =
      left === null || right === null
        ? Number(left !== null) - Number(right !== null)
        : rank(left, right);
    if (order !== null && order !== 0) return order;
  }
  return 0;
}

export type WarehouseReport = Extract<ReportDefinitionInput, { kind: 'warehouse' }>;

/** Reads each table once, for the one member who opened it, however many of a dashboard's tiles ask. */
export function readingOnce(
  deps: Pick<InsightDependencies, 'warehouseRows'>,
): Pick<InsightDependencies, 'warehouseRows'> {
  const read = new Map<WarehouseTableName, Promise<WarehouseRead>>();
  return {
    warehouseRows: (tx, table, reader) => {
      const found = read.get(table) ?? deps.warehouseRows(tx, table, reader);
      read.set(table, found);
      return found;
    },
  };
}

export type Worked =
  | { readonly status: 'figures'; readonly figures: ReportFigures }
  /** The tool is off, the table is not fed here, the reader's role does not open it, or a column is kept back by its data contract. */
  | { readonly status: 'off' | 'unavailable' | 'closed' | 'column' };

export async function figuresOf(
  deps: Pick<InsightDependencies, 'warehouseRows'>,
  tx: Tx,
  reader: Reader,
  { source: table, measures, groupBy, filters }: WarehouseReport,
  now: Date = new Date(),
): Promise<Worked> {
  const source = await deps.warehouseRows(tx, table, reader);
  if (source.status !== 'rows') return { status: source.status };
  const groups = Object.values(groupBy).map(groupOf);
  const used = [
    ...Object.values(measures).flatMap((measure) => measure.split('.').slice(1)),
    ...groups.map(({ column }) => column),
    ...Object.values(filters).map(({ field }) => field),
  ];
  if (used.some((column) => !source.columns.includes(column))) return { status: 'column' };

  const columns: Readonly<Record<string, { type: string }>> = warehouseTables[table].columns;
  const isTime = (column: string) => timeColumnTypes.includes(columns[column]?.type ?? '');
  const needsCalendar =
    groups.some(({ bucket }) => bucket !== null) ||
    Object.values(filters).some(({ field }) => isTime(field));
  const { zone, yearStartMonth } = needsCalendar
    ? await calendar(tx)
    : { zone: 'UTC', yearStartMonth: 1 };
  const today = todayIn(zone, now);
  // A filter on a date or a time compares days on the organisation's own
  // calendar, so "due before today" means its today.
  const tests = Object.values(filters).map((filter) => {
    if (!isTime(filter.field)) return { filter, read: cell };
    const day = filterDayOf(filter.value);
    const value = day === null ? filter.value : dateOfFilterDay(day, today, yearStartMonth);
    return DATE.test(String(value))
      ? {
          filter: { ...filter, value },
          read: (row: WarehouseRow, column: string) => dayOf(cell(row, column), zone),
        }
      : { filter, read: cell };
  });
  const kept = source.rows.filter((row) =>
    tests.every(({ filter, read }) => passes(read(row, filter.field), filter)),
  );
  const grouped = new Map<string, { values: Value[]; rows: WarehouseRow[]; gap?: true }>();
  for (const row of kept) {
    const values = groups.map(({ column, bucket }) =>
      bucket === null
        ? cell(row, column)
        : bucketOf(cell(row, column), bucket, zone, yearStartMonth),
    );
    const key = JSON.stringify(values);
    const group = grouped.get(key) ?? { values, rows: [] };
    group.rows.push(row);
    grouped.set(key, group);
  }
  // With no grouping the whole table is one group, which is there even when it holds no rows.
  if (groups.length === 0 && grouped.size === 0) grouped.set('[]', { values: [], rows: [] });
  // Grouped by time, and at most by a currency besides, every period from the
  // first to the last has its row, so a figure over time shows the months
  // nothing happened in as nothing.
  const timeAt = groups.findIndex(({ bucket }) => bucket !== null);
  const bucket = groups[timeAt]?.bucket ?? null;
  const rest = groups.filter((_, index) => index !== timeAt);
  if (bucket !== null && rest.every(({ column }) => column === 'currency')) {
    const found = [...grouped.values()].map(({ values }) => values);
    const periods = found.flatMap((values) => {
      const period = values[timeAt];
      return typeof period === 'string' ? [period] : [];
    });
    const lines = new Map(
      found.map((values) => [JSON.stringify(values.toSpliced(timeAt, 1)), values]),
    );
    for (const period of periodsBetween(periods, bucket, MAX_REPORT_ROWS)) {
      for (const line of lines.values()) {
        const values = line.with(timeAt, period);
        const key = JSON.stringify(values);
        if (!grouped.has(key)) grouped.set(key, { values, rows: [], gap: true });
      }
    }
  }
  const ordered = [...grouped.values()].sort((a, b) => byGroup(a.values, b.values));
  const shown = ordered.slice(0, MAX_REPORT_ROWS);

  // Programmes, rounds and organisations by name as well as id.
  const names: Record<string, Record<string, string>> = {};
  for (const [index, [itemId, group]] of Object.entries(groupBy).entries()) {
    const { column, bucket } = groupOf(group);
    if (bucket !== null || !namesRecords(column)) continue;
    const ids = new Set(
      shown.flatMap(({ values }) => {
        const value = values[index];
        return typeof value === 'string' ? [value] : [];
      }),
    );
    const found = await namesOf(deps, tx, reader, column, ids);
    if (Object.keys(found).length > 0) names[itemId] = found;
  }

  return {
    status: 'figures',
    figures: {
      columns: [
        ...Object.keys(groupBy).map((itemId) => ({ itemId, role: 'group' as const })),
        ...Object.keys(measures).map((itemId) => ({ itemId, role: 'measure' as const })),
      ],
      rows: shown.map(({ values, rows, gap }) => [
        ...values,
        // A period nothing happened in adds up to nothing, not to an unknown.
        ...Object.values(measures).map((measure) =>
          gap === true && measure.startsWith('sum.') ? 0 : measureOf(measure, rows),
        ),
      ]),
      truncated: ordered.length > MAX_REPORT_ROWS,
      ...(source.leftOut === true && { leftOut: true }),
      names,
    },
  };
}
