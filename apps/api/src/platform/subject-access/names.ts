// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A person's rows point at roles, programmes, events and lists by id, which
// means nothing to them. Each id is shown beside the name of what it points
// at, where that name may be read (packages/db/src/record-names.ts). The
// fields a funder made for itself are shown under the names it gave them.

import { recordNames, type Transaction } from '@pixel-scientists/db';
import { idSchema } from '@pixel-scientists/domain';
import {
  currencyOf,
  customValueWords,
  readCustomFields,
  readCustomValues,
  type CustomField,
  type CustomValue,
} from '@pixel-scientists/domain/platform';
import type { ShownValue, SubjectDataRow } from '@pixel-scientists/domain/platform/subject-access';

import type { ModuleData } from './registry.ts';

/** The column a record keeps the funder's own fields in. */
const OWN_FIELDS = '.custom';

type OwnFields = (stored: unknown) => ShownValue;

/** How to show a record's own fields. A field since removed keeps its key, so nothing held goes unsaid. */
async function ownFieldWords(tx: Transaction<unknown>): Promise<OwnFields> {
  const tenant = await tx
    .$extendTables<{ 'app.tenant': { custom_fields: unknown; base_currency: string } }>()
    .selectFrom('app.tenant')
    .select(['custom_fields', 'base_currency'])
    .executeTakeFirst();
  const fields = new Map(
    readCustomFields(tenant?.custom_fields).map((field) => [field.key, field]),
  );
  const currency = currencyOf(tenant?.base_currency ?? '');
  const words = (field: CustomField | undefined, value: CustomValue) => {
    if (field?.type === 'money' && typeof value === 'number') {
      return { amountMinor: value, currency };
    }
    if (field === undefined || field.options.length > 0) {
      return field === undefined ? String(value) : customValueWords(field, value);
    }
    return Array.isArray(value) ? value.join(', ') : value;
  };
  return (stored) => ({
    answers: Object.entries(readCustomValues(stored)).flatMap(([key, value]) =>
      value === null
        ? []
        : [{ question: fields.get(key)?.label ?? key, answer: words(fields.get(key), value) }],
    ),
  });
}

/** The same rows, with each id that has a name shown by it. */
export async function withNames(
  tx: Transaction<unknown>,
  modules: ModuleData,
): Promise<ModuleData> {
  const wanted = new Map<string, Set<string>>();
  for (const row of Object.values(modules).flatMap((tables) => Object.values(tables).flat())) {
    for (const [field, { value }] of Object.entries(row)) {
      const id = idSchema.safeParse(value);
      if (id.success) wanted.set(field, (wanted.get(field) ?? new Set()).add(id.data));
    }
  }
  const names = await recordNames(tx, wanted);
  const ownFields = await ownFieldWords(tx);

  const named = (row: SubjectDataRow): SubjectDataRow =>
    Object.fromEntries(
      Object.entries(row).map(([field, cell]) => {
        if (field.endsWith(OWN_FIELDS)) return [field, { ...cell, shown: ownFields(cell.value) }];
        const name = typeof cell.value === 'string' ? names.get(field)?.get(cell.value) : undefined;
        return [field, name === undefined ? cell : { ...cell, shown: name }];
      }),
    );
  return Object.fromEntries(
    Object.entries(modules).map(([module, tables]) => [
      module,
      Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, rows.map(named)])),
    ]),
  );
}
