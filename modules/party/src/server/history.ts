// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Value history (ADR 0025): one row for each party field a change touched,
// written in the same transaction as the change. The values are personal, so
// they reach staff through console reads only and never an audit event, a
// log line or a problem.

import { readCustomFields } from '@pixel-scientists/domain/platform';

import type {
  OwnValueField,
  PartyKind,
  ValueHistoryField,
  ValueHistoryPage,
} from '../contracts/index.ts';
import { decodeCursor, encodeCursor } from './organisations.ts';
import { partyMergeSet } from './subject-data.ts';
import { partyDb, type PartyDb, type Tx } from './tables.ts';

const PAGE_SIZE = 25;

export interface FieldChange {
  readonly field: ValueHistoryField | OwnValueField;
  readonly before: string | null;
  readonly after: string | null;
}

type Values = Readonly<Record<string, string | null>>;

/** The changes from `current` to `next`, a field named `<kind>.<column>` for each column that differs. */
export function fieldChanges(kind: PartyKind, current: Values, next: Values): FieldChange[] {
  return Object.keys(next)
    .filter((column) => current[column] !== next[column])
    .map((column) => ({
      field: `${kind}.${column}` as ValueHistoryField,
      before: current[column] ?? null,
      after: next[column] ?? null,
    }));
}

/**
 * Keep the changes, naming the member who made them, or none for the system.
 * For an API client's the member is its approver, and the column's own
 * default names the client from the transaction (migration 0453).
 */
export async function writeHistory(
  db: PartyDb,
  party: { readonly id: string; readonly kind: PartyKind },
  changedBy: string | null,
  changes: readonly FieldChange[],
): Promise<void> {
  if (changes.length === 0) return;
  await db
    .insertInto('party.value_history')
    .values((eb) =>
      changes.map(({ field, before, after }) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        party_id: party.id,
        party_kind: party.kind,
        field_id: field,
        old_value: before,
        new_value: after,
        changed_by: changedBy,
      })),
    )
    .execute();
}

/** The same for a change of a person's name made by the platform for a member, on their account page. */
export const recordPersonChange = (
  tx: Tx,
  personId: string,
  changedBy: string,
  current: Values,
  next: Values,
): Promise<void> =>
  writeHistory(
    partyDb(tx),
    { id: personId, kind: 'person' },
    changedBy,
    fieldChanges('person', current, next),
  );

/** Says that the changes from here on are an import's, or no longer, which the column's default keeps (migration 0644). */
export async function markImport(tx: Tx, on: boolean): Promise<void> {
  await tx
    .selectNoFrom((eb) =>
      eb
        .fn<string>('set_config', [
          eb.val('app.party_import'),
          eb.val(on ? 'on' : ''),
          eb.lit(true),
        ])
        .as('marked'),
    )
    .execute();
}

/**
 * The fields of each party whose last change was not an import's, with when
 * it was made. A change from before imports were marked is left out.
 */
export async function changedByHand(
  tx: Tx,
  ids: readonly string[],
): Promise<ReadonlyMap<string, ReadonlyMap<string, Date>>> {
  const found = new Map<string, Map<string, Date>>();
  if (ids.length === 0) return found;
  const rows = await partyDb(tx)
    .selectFrom('party.value_history')
    .distinctOn(['party_id', 'field_id'])
    .select(['party_id', 'field_id', 'changed_at', 'by_import'])
    .where('party_id', 'in', ids)
    .orderBy('party_id')
    .orderBy('field_id')
    .orderBy('changed_at', 'desc')
    .execute();
  for (const row of rows.filter(({ by_import: imported }) => imported === false)) {
    const fields = found.get(row.party_id) ?? new Map<string, Date>();
    found.set(row.party_id, fields.set(row.field_id, row.changed_at));
  }
  return found;
}

/** Names of members by membership id, from their person in this tenant. */
export async function memberNames(tx: Tx, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, string | null>();
  const rows = await partyDb(tx)
    .selectFrom('app.membership as m')
    .leftJoin('party.person as p', 'p.user_id', 'm.user_id')
    .select(['m.id', 'p.given_name', 'p.family_name'])
    .where('m.id', 'in', [...new Set(ids)])
    .execute();
  return new Map(
    rows.map((row) => [
      row.id,
      [row.given_name, row.family_name].filter((part) => part).join(' ') || null,
    ]),
  );
}

const isOwn = (field: ValueHistoryField | OwnValueField): field is OwnValueField =>
  field.includes('.custom.');

/** What the funder calls each of its own fields now, or its key once the field has gone. */
async function ownFieldNames(tx: Tx): Promise<(field: OwnValueField) => string> {
  const row = await tx
    .$extendTables<{ 'app.tenant': { custom_fields: unknown } }>()
    .selectFrom('app.tenant')
    .select('custom_fields')
    .executeTakeFirst();
  const labels = new Map(
    readCustomFields(row?.custom_fields).map(({ key, label }) => [key, label]),
  );
  return (field) => {
    const key = field.slice(field.indexOf('.custom.') + '.custom.'.length);
    return labels.get(key) ?? key;
  };
}

/**
 * A page of the party's history and that of every party merged into it,
 * newest first. Null if the cursor names no entry of it.
 */
export async function readHistory(
  tx: Tx,
  partyId: string,
  cursor: string | undefined,
): Promise<ValueHistoryPage | null> {
  const db = partyDb(tx);
  const ids = await partyMergeSet(tx, partyId);
  let select = db
    .selectFrom('party.value_history')
    .select(['id', 'field_id', 'old_value', 'new_value', 'changed_at', 'changed_by', 'client_id'])
    .select('by_import')
    .where('party_id', 'in', ids)
    .orderBy('changed_at', 'desc')
    .orderBy('id', 'desc')
    .limit(PAGE_SIZE + 1);
  if (cursor !== undefined) {
    const after = decodeCursor(cursor);
    const known =
      after === null
        ? undefined
        : await db
            .selectFrom('party.value_history')
            .select('id')
            .where('id', '=', after)
            .where('party_id', 'in', ids)
            .executeTakeFirst();
    if (known === undefined) return null;
    // The row's own timestamp, at the database's precision, not a rounded copy of it.
    select = select.where((eb) => {
      const at = () =>
        eb
          .selectFrom('party.value_history as h')
          .select('h.changed_at')
          .where('h.id', '=', known.id);
      return eb.or([
        eb('changed_at', '<', at()),
        eb.and([eb('changed_at', '=', at()), eb('id', '<', known.id)]),
      ]);
    });
  }
  const rows = await select.execute();
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  const names = page.some(({ field_id: field }) => isOwn(field)) ? await ownFieldNames(tx) : null;
  const members = await memberNames(
    tx,
    page.flatMap(({ changed_by: by }) => by ?? []),
  );
  return {
    entries: page.map((row) => ({
      fieldId: row.field_id,
      ...(isOwn(row.field_id) && names !== null ? { fieldName: names(row.field_id) } : {}),
      previousValue: row.old_value,
      newValue: row.new_value,
      changedAt: row.changed_at.toISOString(),
      changedBy: row.changed_by,
      changedByName: row.changed_by === null ? null : (members.get(row.changed_by) ?? null),
      ...(row.by_import === null ? {} : { byImport: row.by_import }),
      clientId: row.client_id,
    })),
    nextCursor: rows.length > PAGE_SIZE && last !== undefined ? encodeCursor(last.id) : null,
  };
}
