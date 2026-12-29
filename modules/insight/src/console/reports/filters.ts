// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A report's filters as the form holds them, and in words: "Due on is before
// today". Money is asked for and shown in pounds and pence, though the
// warehouse keeps it in pence.

import { ProblemError } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import { warehouseTables } from '@pixel-scientists/domain/warehouse';

import { filterDayOf, filterDays, filterDayValue, namesRecords } from '../../contracts/index.ts';
import type { FilterDay, ReportDefinition } from '../../contracts/index.ts';
import { columnWords, formatDate, plainName } from '../format.ts';
import { showGroup } from './ReportResult.tsx';

export type Filter = Extract<ReportDefinition, { kind: 'warehouse' }>['filters'][string];
export type Operator = Filter['operator'];

/** What a column holds, which decides how a filter on it is asked for. */
export type Asks = 'choice' | 'number' | 'money' | 'day' | 'yesno' | 'presence';

/** One filter in the form. A value is kept as typed until the report is saved. */
export interface DraftFilter {
  id: string;
  field: string;
  operator: Operator;
  value: string;
}

const typeOf = (source: string, column: string): string =>
  (warehouseTables as Record<string, { columns: Record<string, { type: string }> }>)[source]
    ?.columns[column]?.type ?? 'text';

export function asksOf(source: string, column: string): Asks {
  const type = typeOf(source, column);
  if (type === 'date' || type === 'timestamptz') return 'day';
  if (type === 'boolean') return 'yesno';
  if (type === 'integer' || type === 'bigint' || type === 'numeric')
    return column.endsWith('_minor') ? 'money' : 'number';
  // A record with no name would have to be picked by its id, so only whether there is one is asked.
  return type === 'uuid' && !namesRecords(column) ? 'presence' : 'choice';
}

const PRESENCE = { not_null: 'is set', is_null: 'is not set' } as const;
const AMOUNT = {
  gte: 'is at least',
  lte: 'is at most',
  gt: 'is more than',
  lt: 'is less than',
  eq: 'is exactly',
  ne: 'is not',
  ...PRESENCE,
} as const;
const operators: Record<Asks, Partial<Record<Operator, string>>> = {
  choice: { eq: 'is', ne: 'is not', ...PRESENCE },
  yesno: { eq: 'is', ...PRESENCE },
  number: AMOUNT,
  money: AMOUNT,
  day: {
    gte: 'is on or after',
    lte: 'is on or before',
    gt: 'is after',
    lt: 'is before',
    eq: 'is on',
    ...PRESENCE,
  },
  presence: PRESENCE,
};

/** Words for every operator, for one an older report holds that the form does not offer. */
const anyOperator: Record<Operator, string> = { ...AMOUNT };

export const operatorWords = (asks: Asks, operator: Operator): string =>
  operators[asks][operator] ?? anyOperator[operator];

/** The operators to choose from, with the one a filter already has. */
export function operatorsFor(asks: Asks, held?: Operator): Operator[] {
  const offered = Object.keys(operators[asks]) as Operator[];
  return held === undefined || offered.includes(held) ? offered : [held, ...offered];
}

export const takesValue = (operator: Operator): boolean =>
  operator !== 'is_null' && operator !== 'not_null';

export const dayLabels: Record<FilterDay, string> = {
  today: 'today',
  in_30_days: '30 days from now',
  in_90_days: '90 days from now',
  '30_days_ago': '30 days ago',
  '3_months_ago': '3 months ago',
  '6_months_ago': '6 months ago',
  '12_months_ago': '12 months ago',
  '12_months_ago_month_start': 'the start of the month 12 months ago',
  financial_year_start: 'the start of this financial year',
};

export const dayChoices = filterDays.map((day) => ({
  value: filterDayValue(day),
  label: plainName(dayLabels[day]),
}));

/** A new filter on a column, ready to fill in. */
export function newFilter(source: string, field: string): DraftFilter {
  const asks = asksOf(source, field);
  return {
    id: crypto.randomUUID(),
    field,
    operator: operatorsFor(asks)[0] ?? 'eq',
    value: asks === 'day' ? filterDayValue('12_months_ago') : asks === 'yesno' ? 'true' : '',
  };
}

export const draftFilterOf = (source: string, id: string, filter: Filter): DraftFilter => ({
  id,
  field: filter.field,
  operator: filter.operator,
  value:
    filter.value === null
      ? ''
      : asksOf(source, filter.field) === 'money' && typeof filter.value === 'number'
        ? String(filter.value / 100)
        : String(filter.value),
});

const refused = (place: number, column: string, what: string) =>
  new ProblemError(400, 'Check the filters and try again.', {
    errors: [
      {
        field: 'filters',
        message: `Filter ${String(place)}, ${columnWords(column)}: ${what}`,
      },
    ],
  });

/** The filter to save. One not filled in is refused, by its place in the list. */
export function filterOf(source: string, draft: DraftFilter, place: number): Filter {
  const { field, operator } = draft;
  if (!takesValue(operator)) return { field, operator, value: null };
  const text = draft.value.trim();
  const asks = asksOf(source, field);
  if (asks === 'number' || asks === 'money') {
    const amount = text === '' ? Number.NaN : Number(text.replace(/[£$€,\s]/g, ''));
    if (!Number.isFinite(amount)) throw refused(place, field, 'enter a number.');
    return { field, operator, value: asks === 'money' ? Math.round(amount * 100) : amount };
  }
  if (asks === 'yesno') return { field, operator, value: text === 'true' };
  if (text === '') {
    throw refused(place, field, asks === 'day' ? 'enter a date.' : 'choose what it is.');
  }
  return { field, operator, value: text };
}

/** A filter's value in words, or null for a record, whose name is not in the report. */
export function valueWords(source: string, { field, value }: Filter): string | null {
  const asks = asksOf(source, field);
  if (typeOf(source, field) === 'uuid') return null;
  if (asks === 'day' && typeof value === 'string') {
    const day = filterDayOf(value);
    return day === null ? formatDate(value) : dayLabels[day];
  }
  if (asks === 'money' && typeof value === 'number') {
    return formatNumber(value / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  const words = showGroup(value);
  return asks === 'yesno' ? words.toLowerCase() : words;
}
