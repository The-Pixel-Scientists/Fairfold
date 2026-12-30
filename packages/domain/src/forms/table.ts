// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The totals of a table question's totalled columns, worked out the same way
// wherever the table is shown. Blank cells count as nothing; a cell that is
// not a number, or not an amount in the column's currency, leaves its column
// with no total, so a wrong figure is never shown as a sum. A total may have to
// equal another answer, such as the amount asked for, before a form is sent.

import { formatNumber } from '../platform/formats.ts';
import { formatMoney, moneySchema, type Money } from '../platform/money.ts';
import type { FormField, TableColumn, TableField } from './definition.ts';
import { formMessages as m } from './messages.ts';

/** A number column's sum, a currency column's amount, or `null` when it cannot be worked out. */
export type TableTotal = number | Money | null;

/** A cell's number, in minor units for an amount, or undefined when it has none. */
function figure(column: TableColumn, cell: unknown): number | undefined {
  if (column.type === 'number') {
    return typeof cell === 'number' && Number.isFinite(cell) ? cell : undefined;
  }
  const money = moneySchema.safeParse(cell);
  const currency = column.type === 'currency' ? column.currency : undefined;
  return money.success && money.data.currency === currency ? money.data.amountMinor : undefined;
}

/** Each totalled number and currency column's total, keyed by column id. */
export function tableTotals(
  field: TableField,
  rows: readonly Readonly<Record<string, unknown>>[],
): Record<string, TableTotal> {
  const totals: Record<string, TableTotal> = {};
  for (const column of field.columns) {
    if (!column.total || (column.type !== 'number' && column.type !== 'currency')) continue;
    const figures = rows
      .map((row) => (Object.hasOwn(row, column.id) ? row[column.id] : null))
      .filter((cell) => cell !== null && cell !== undefined)
      .map((cell) => figure(column, cell));
    const sum = figures.reduce<number>((total, value) => total + (value ?? Number.NaN), 0);
    if (column.type === 'number') totals[column.id] = Number.isFinite(sum) ? sum : null;
    else {
      totals[column.id] = Number.isSafeInteger(sum)
        ? { amountMinor: sum, currency: column.currency }
        : null;
    }
  }
  return totals;
}

/** Whether a column's total and a question's answer are the same kind of figure (#733). */
export function canCompare(column: TableColumn, question: FormField): boolean {
  if (column.type === 'currency') {
    return question.type === 'currency' && question.currency === column.currency;
  }
  return column.type === 'number' && question.type === 'number';
}

/** Sums of decimals such as 0.1 and 0.2 come out a hair from what a person adds up. */
const same = (a: number, b: number): boolean =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * What is wrong with a table whose totals must equal other answers. A total or
 * an answer that is missing or cannot be read is a problem of its own, said
 * where it is, so nothing is said about it here.
 */
export function totalProblems(
  field: TableField,
  rows: readonly Readonly<Record<string, unknown>>[],
  answered: ReadonlyMap<string, { readonly field: FormField; readonly value: unknown }>,
): string[] {
  const totals = tableTotals(field, rows);
  return field.columns.flatMap((column) => {
    if (!('mustEqual' in column) || column.mustEqual === undefined) return [];
    const other = answered.get(column.mustEqual);
    const total = totals[column.id];
    if (other === undefined || other.field.type === 'content') return [];
    if (total === undefined || total === null || !canCompare(column, other.field)) return [];
    const { label } = other.field;
    if (typeof total === 'number') {
      const { value } = other;
      if (typeof value !== 'number' || same(total, value)) return [];
      return [m.totalMustEqual(formatNumber(total), label, formatNumber(value))];
    }
    const money = moneySchema.safeParse(other.value);
    if (!money.success || money.data.currency !== total.currency) return [];
    if (money.data.amountMinor === total.amountMinor) return [];
    return [m.totalMustEqual(formatMoney(total), label, formatMoney(money.data))];
  });
}
