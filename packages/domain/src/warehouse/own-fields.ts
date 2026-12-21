// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own fields as warehouse rows (#180): every field on an
// organisation or a grant that is not marked personal, of every type. A list
// or yes-or-no field gives one row for each choice a record holds, keyed
// `<record>:<field>:<choice>`, so a dashboard can count organisations or
// grants by it. Any other field gives one row, keyed `<record>:<field>`,
// with its value as words and, for a number, an amount of money or a date,
// in a typed column too. A changed value keeps its key, so the warehouse
// keeps each version of it as it keeps every other row.
//
// Fields on people never reach here: they hold personal data, and only
// organisation and grant fields are read. Typed words are cleaned again on
// the way out (cleanCustomText) and cut to the longest a field may hold, so
// a value kept before cleaning began reaches the warehouse as one kept now.

import {
  cleanCustomText,
  MAX_CUSTOM_LONG_TEXT,
  type CustomField,
  type CustomFieldRecord,
} from '../platform/fields.ts';
import { formatMoney, type Currency } from '../platform/money.ts';

/** The field types whose values are coded choices: one row for each choice held. */
const codedTypes: ReadonlySet<CustomField['type']> = new Set([
  'choice',
  'select',
  'multi_choice',
  'yes_no',
]);

/** The largest figure a `numeric` column takes from a number field, so every warehouse can hold it. */
const MAX_FIGURE = 1e15;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface OwnFieldRow {
  readonly id: string;
  readonly field: string;
  readonly field_label: string;
  /** The field's type, such as `choice`, `text` or `money`. */
  readonly field_type: string;
  readonly value: string;
  readonly value_label: string;
  /** A number field's value. */
  readonly value_number: number | null;
  /** A money field's value, in minor units of `currency`. */
  readonly value_minor: number | null;
  /** The currency of a money field: the funder's base currency. */
  readonly currency: string | null;
  /** A date field's value, as `YYYY-MM-DD`. */
  readonly value_date: string | null;
}

/** The fields on a kind of record that are not personal data, of every type, in the funder's order. */
export function warehouseOwnFields(
  fields: readonly CustomField[],
  record: Exclude<CustomFieldRecord, 'person'>,
): CustomField[] {
  return fields.filter(
    (field) => field.records.includes(record) && field.classification !== 'personal',
  );
}

/**
 * One record's rows, in the field's order. A choice the field no longer
 * offers (since removed) is left out, as the console leaves it out, and so
 * is a value of the wrong kind for its field.
 */
export function ownFieldRows(
  recordId: string,
  fields: readonly CustomField[],
  stored: unknown,
  currency: Currency = 'GBP',
): OwnFieldRow[] {
  const values =
    stored !== null && typeof stored === 'object' && !Array.isArray(stored)
      ? (stored as Readonly<Record<string, unknown>>)
      : {};
  const rows: OwnFieldRow[] = [];
  for (const field of fields) {
    if (!Object.hasOwn(values, field.key)) continue;
    const held = values[field.key];
    const row = (
      id: string,
      value: string,
      label: string,
      typed: Partial<
        Pick<OwnFieldRow, 'value_number' | 'value_minor' | 'currency' | 'value_date'>
      > = {},
    ): OwnFieldRow => ({
      id,
      field: field.key,
      field_label: field.label,
      field_type: field.type,
      value,
      value_label: label,
      value_number: typed.value_number ?? null,
      value_minor: typed.value_minor ?? null,
      currency: typed.currency ?? null,
      value_date: typed.value_date ?? null,
    });
    const coded = (value: string, label: string) =>
      row(`${recordId}:${field.key}:${value}`, value, label);
    const single = `${recordId}:${field.key}`;

    if (codedTypes.has(field.type)) {
      if (field.type === 'yes_no') {
        if (typeof held === 'boolean') rows.push(coded(held ? 'yes' : 'no', held ? 'Yes' : 'No'));
        continue;
      }
      const keys = new Set(
        Array.isArray(held) ? held.filter((key) => typeof key === 'string') : [held],
      );
      for (const option of field.options) {
        if (keys.has(option.key)) rows.push(coded(option.key, option.label));
      }
      continue;
    }

    switch (field.type) {
      case 'number': {
        if (typeof held !== 'number' || !Number.isFinite(held)) break;
        const words = String(held);
        rows.push(
          row(single, words, words, {
            value_number: Math.abs(held) < MAX_FIGURE ? held : null,
          }),
        );
        break;
      }
      case 'money': {
        if (!Number.isSafeInteger(held) || typeof held !== 'number') break;
        rows.push(
          row(single, String(held), formatMoney({ amountMinor: held, currency }), {
            value_minor: held,
            currency,
          }),
        );
        break;
      }
      case 'date': {
        if (typeof held !== 'string' || !DAY.test(held)) break;
        rows.push(row(single, held, held, { value_date: held }));
        break;
      }
      default: {
        if (typeof held !== 'string') break;
        const words = cleanCustomText(held, field.type).slice(0, MAX_CUSTOM_LONG_TEXT);
        if (words.length > 0) rows.push(row(single, words, words));
      }
    }
  }
  return rows;
}
