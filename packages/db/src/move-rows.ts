// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Changes which party a table's rows name, for a module's part of undoing a
// party merge (ADR 0025). It runs in the merge's own transaction, where
// row-level security shows the session's own tenant and nothing else.

import type { Transaction } from 'kysely';

/** A column that names a party. Both names come from a module's source, never from a request. */
export interface PartyColumn {
  readonly table: string;
  readonly column: string;
}

/**
 * Of the rows with an id in `only`, makes each one that names `from` name
 * `to`, and gives their ids. A row that names somebody else by now is left
 * out, which is how an unmerge finds that it has moved again since.
 */
export async function moveRows(
  tx: Transaction<unknown>,
  { table, column }: PartyColumn,
  { from, to }: { readonly from: string; readonly to: string },
  only: readonly string[],
): Promise<string[]> {
  if (only.length === 0) return [];
  const rows = await tx
    .$extendTables<Record<string, Record<string, string>>>()
    .updateTable(table)
    .set({ [column]: to })
    .where(column, '=', from)
    .where('id', 'in', [...only])
    .returning('id')
    .execute();
  return rows.map(({ id }) => id);
}
