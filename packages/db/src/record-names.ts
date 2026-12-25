// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What an id stands for, in words: a role by its title, a payment's method by
// its name. The database's own foreign keys say where a column points, so a
// new table needs nothing here. Read in the caller's tenant transaction and
// as the caller's role, so what row-level security hides, or the role may not
// read, has no name.
//
// Only a name the classification map holds as public or internal is read. An
// id that points at a person, or at a member of staff, keeps no name.

import { sql, type Transaction } from 'kysely';

import { classification } from '../classification.ts';

/** The columns a record is known by. The first a table has is the one read. */
const NAME_COLUMNS = ['title', 'name', 'label', 'words', 'starts_at'];
/** A party's id is its organisation's too, and an organisation's name is not a person's. */
const NAMED_BY: Readonly<Record<string, string>> = { 'party.party': 'party.organisation' };
/** The most names read from one table at a time. */
const BATCH = 1000;

/** By field id, `<schema>.<table>.<column>`: the ids found there, or their names. */
export type IdsByField = ReadonlyMap<string, ReadonlySet<string>>;
export type NamesByField = ReadonlyMap<string, ReadonlyMap<string, string>>;

interface Reference {
  readonly field: string;
  /** `<schema>.<table>`: where the names are. */
  readonly target: string;
  /** Which of NAME_COLUMNS the caller may read there. */
  readonly columns: readonly string[];
}

/** Every column that holds the id of a record in another table. */
async function references<DB>(trx: Transaction<DB>): Promise<readonly Reference[]> {
  const { rows } = await sql<Reference>`
    SELECT DISTINCT
           fn.nspname || '.' || f.relname || '.' || fa.attname AS field,
           tn.nspname || '.' || t.relname AS target,
           ARRAY(SELECT na.attname::text FROM pg_catalog.pg_attribute na
                  WHERE na.attrelid = t.oid AND na.attnum > 0 AND NOT na.attisdropped
                    AND na.attname = ANY (${NAME_COLUMNS}::text[])
                    AND pg_catalog.has_column_privilege(t.oid, na.attnum, 'SELECT')) AS columns
      FROM pg_catalog.pg_constraint k
      JOIN pg_catalog.pg_class f ON f.oid = k.conrelid
      JOIN pg_catalog.pg_namespace fn ON fn.oid = f.relnamespace
      CROSS JOIN LATERAL ROWS FROM (pg_catalog.unnest(k.conkey), pg_catalog.unnest(k.confkey))
           AS pair (from_column, to_column)
      JOIN pg_catalog.pg_attribute fa ON fa.attrelid = f.oid AND fa.attnum = pair.from_column
      JOIN pg_catalog.pg_attribute ka ON ka.attrelid = k.confrelid AND ka.attnum = pair.to_column
      JOIN pg_catalog.pg_namespace tn ON pg_catalog.has_schema_privilege(tn.oid, 'USAGE')
      JOIN pg_catalog.pg_class t ON t.relnamespace = tn.oid AND t.relkind = 'r'
       AND tn.nspname || '.' || t.relname = COALESCE(
             ${JSON.stringify(NAMED_BY)}::jsonb ->> k.confrelid::regclass::text,
             k.confrelid::regclass::text)
      JOIN pg_catalog.pg_attribute ia ON ia.attrelid = t.oid AND ia.attname = 'id'
       AND pg_catalog.has_column_privilege(t.oid, ia.attnum, 'SELECT')
     WHERE k.contype = 'f' AND ka.attname = 'id'
  `.execute(trx);
  return rows;
}

/** The column a table's records are known by, or null where none of them may be shown. */
function nameColumn({ target, columns }: Reference): string | null {
  const fields = Object.hasOwn(classification, target) ? classification[target] : undefined;
  return (
    NAME_COLUMNS.find((column) => {
      const sensitivity = fields?.[column]?.sensitivity;
      return columns.includes(column) && (sensitivity === 'public' || sensitivity === 'internal');
    }) ?? null
  );
}

/** The names of the records those ids point at, for each field that points at any. */
export async function recordNames<DB>(
  trx: Transaction<DB>,
  wanted: IdsByField,
): Promise<NamesByField> {
  const names = new Map<string, Map<string, string>>();
  const targets = new Map<string, { reference: Reference; ids: Set<string>; fields: string[] }>();
  for (const reference of await references(trx)) {
    const ids = wanted.get(reference.field);
    if (ids === undefined) continue;
    const held = targets.get(reference.target) ?? { reference, ids: new Set(), fields: [] };
    ids.forEach((id) => held.ids.add(id));
    held.fields.push(reference.field);
    targets.set(reference.target, held);
  }

  const db = trx as unknown as Transaction<Record<string, Record<string, unknown>>>;
  for (const [target, { reference, ids, fields }] of targets) {
    const column = nameColumn(reference);
    if (column === null) continue;
    const all = [...ids];
    for (let start = 0; start < all.length; start += BATCH) {
      const rows = await db
        .selectFrom(target)
        .select(['id', column])
        .where('id', 'in', all.slice(start, start + BATCH))
        .execute();
      for (const row of rows) {
        const value = row[column];
        const name = value instanceof Date ? value.toISOString() : value;
        if (typeof name !== 'string' || name === '') continue;
        for (const field of fields) {
          const held = names.get(field) ?? new Map<string, string>();
          names.set(field, held.set(String(row['id']), name));
        }
      }
    }
  }
  return names;
}
