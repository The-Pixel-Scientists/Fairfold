// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An organisation's values for the funder's own fields (migration 0261). The
// definitions are the tenant's (app.tenant.custom_fields); the values sit on
// party.organisation.custom. A read answers only the fields defined for
// organisations now, and a value that no longer suits its field reads as
// empty; a change keeps every value it does not name, so a field taken away
// and put back finds its values again.

import {
  fieldsFor,
  mergeCustomValues,
  readCustomFields,
  shownCustomValues,
  type CustomFieldValues,
  type CustomValues,
} from '@pixel-scientists/domain/platform';

import type { Tx } from './tables.ts';

type FieldTables = {
  'app.tenant': { id: string; custom_fields: unknown };
  'party.organisation': {
    id: string;
    custom: { __select__: unknown; __insert__: never; __update__: string };
  };
};

const fieldsDb = (tx: Tx) => tx.$extendTables<FieldTables>();

/** The tenant's own fields: the session's tenant is the one row the transaction sees. */
async function definitions(tx: Tx) {
  const row = await fieldsDb(tx)
    .selectFrom('app.tenant')
    .select('custom_fields')
    .executeTakeFirst();
  return readCustomFields(row?.custom_fields);
}

/** The organisation's fields and values, or null for an id this tenant does not hold. */
export async function organisationFields(
  tx: Tx,
  organisationId: string,
  lock = false,
): Promise<(CustomFieldValues & { stored: unknown }) | null> {
  const query = fieldsDb(tx)
    .selectFrom('party.organisation')
    .select('custom')
    .where('id', '=', organisationId);
  const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
  if (row === undefined) return null;
  const all = await definitions(tx);
  return {
    fields: fieldsFor(all, 'organisation'),
    values: shownCustomValues(all, 'organisation', row.custom),
    stored: row.custom,
  };
}

/** Applies a change (CustomValueError when a value does not suit its field) and answers what changed. */
export async function changeOrganisationFields(
  tx: Tx,
  organisationId: string,
  change: CustomValues,
): Promise<{ changed: boolean } | null> {
  const current = await organisationFields(tx, organisationId, true);
  if (current === null) return null;
  const next = mergeCustomValues(current.fields, 'organisation', current.stored, change);
  const changed = JSON.stringify(next) !== JSON.stringify(current.stored ?? {});
  if (changed) {
    await fieldsDb(tx)
      .updateTable('party.organisation')
      .set({ custom: JSON.stringify(next) })
      .where('id', '=', organisationId)
      .execute();
  }
  return { changed };
}
