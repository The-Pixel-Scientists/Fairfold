// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Puts a table's rows in the order they were written, so every run of the
// tenant walk picks the same records. Where a row is stored does not say: in
// a database other tests have used, it may fill a gap their rows left.

/** Sorts `table`'s rows by when they were written, under the name a query gives it. */
export type Order = (table: string, alias?: string, direction?: 'ASC' | 'DESC') => string;

/** More of a table's rows than the walk ever passes over to find one it can use. */
const KEPT = 200;

/**
 * The demo's rows in the order its seed wrote them, then rows added or
 * changed since. The seed writes everything in one transaction, and some of
 * its statements change thousands of rows at once, so its own list of each
 * table's ids settles which came first.
 */
export function orderOf(written: Readonly<Record<string, readonly string[]>>): Order {
  const places = new Map(
    Object.entries(written).map(([table, ids]) => [
      table,
      JSON.stringify(Object.fromEntries(ids.slice(0, KEPT).map((id, place) => [id, place]))),
    ]),
  );
  return (table, alias = table, direction = 'ASC') => {
    const known = places.get(table);
    return [
      `${alias}.xmin::text::bigint`,
      ...(known === undefined ? [] : [`('${known}'::jsonb ->> ${alias}.id::text)::int`]),
      `${alias}.cmin::text::bigint`,
      // Rows the seed wrote together, outside its list, are dated apart.
      ...(known === undefined ? [`to_jsonb(${alias.replace(/^.*\./, '')}) ->> 'created_at'`] : []),
      `${alias}.ctid`,
    ]
      .map((by) => `${by} ${direction} NULLS LAST`)
      .join(', ');
  };
}
