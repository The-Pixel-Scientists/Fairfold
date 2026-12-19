// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own fields as warehouse rows (#180): one row for each choice a
// record holds in a list or yes-or-no field, keyed `<record>:<field>:<choice>`,
// so a dashboard can count organisations or grants by a field the funder
// defined without reading free text. Fields on people never reach here: they
// hold personal data, and only organisation and grant fields are read.

import type { CustomField, CustomFieldRecord } from '../platform/fields.ts';

/** The field types whose values are coded choices. */
const codedTypes: ReadonlySet<CustomField['type']> = new Set([
  'choice',
  'select',
  'multi_choice',
  'yes_no',
]);

export interface OwnFieldRow {
  readonly id: string;
  readonly field: string;
  readonly field_label: string;
  readonly value: string;
  readonly value_label: string;
}

/** The coded fields on a kind of record that are not personal data, in the funder's order. */
export function codedOwnFields(
  fields: readonly CustomField[],
  record: Exclude<CustomFieldRecord, 'person'>,
): CustomField[] {
  return fields.filter(
    (field) =>
      field.records.includes(record) &&
      codedTypes.has(field.type) &&
      field.classification !== 'personal',
  );
}

/**
 * One record's rows: each choice it holds that the field still offers, in
 * the field's order. A stored value the field no longer offers (a choice
 * since removed) is left out, as the console leaves it out.
 */
export function ownFieldRows(
  recordId: string,
  fields: readonly CustomField[],
  stored: unknown,
): OwnFieldRow[] {
  const values =
    stored !== null && typeof stored === 'object' && !Array.isArray(stored)
      ? (stored as Readonly<Record<string, unknown>>)
      : {};
  const rows: OwnFieldRow[] = [];
  for (const field of fields) {
    if (!Object.hasOwn(values, field.key)) continue;
    const held = values[field.key];
    const row = (value: string, label: string): OwnFieldRow => ({
      id: `${recordId}:${field.key}:${value}`,
      field: field.key,
      field_label: field.label,
      value,
      value_label: label,
    });
    if (field.type === 'yes_no') {
      if (typeof held === 'boolean') rows.push(row(held ? 'yes' : 'no', held ? 'Yes' : 'No'));
      continue;
    }
    const keys = new Set(
      Array.isArray(held) ? held.filter((key) => typeof key === 'string') : [held],
    );
    for (const option of field.options) {
      if (keys.has(option.key)) rows.push(row(option.key, option.label));
    }
  }
  return rows;
}
