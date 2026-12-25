// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When a row last changed, for refusing a save made from an older copy of it
// (ADR 0089).

import { sql, type Transaction } from 'kysely';

/**
 * The row's `updated_at`, or null where the caller cannot see such a row. It
 * is locked for the rest of `trx`, so two saves at the same moment take turns
 * and the second reads what the first left. The table is named in code, with
 * its schema, and never by a request.
 */
export async function lockLastChange<DB>(
  trx: Transaction<DB>,
  table: `${string}.${string}`,
  id: string,
): Promise<Date | null> {
  const { rows } = await sql<{ updated_at: Date }>`
    SELECT updated_at FROM ${sql.table(table)} WHERE id = ${id} FOR UPDATE
  `.execute(trx);
  return rows[0]?.updated_at ?? null;
}
