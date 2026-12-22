// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fundraising's part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not the tool is switched on for the tenant: every
// gift, promise, ask, legacy, declaration, claim and thank-you that named
// the loser now names the survivor. A claim keeps the name and address HMRC
// was told. An unmerge gives back what the merge moved, and refuses where
// any of it has moved again since.

import {
  restoreIds,
  restoreResult,
  type RepointParty,
  type RepointRow,
} from '@pixel-scientists/party/contracts';

import type { Tx } from './context.ts';

/** Each table once for each column that names a party. */
const places = [
  { table: 'fundraising.gift', columns: ['donor_party_id'] },
  { table: 'fundraising.promise', columns: ['donor_party_id'] },
  { table: 'fundraising.ask', columns: ['party_id'] },
  { table: 'fundraising.legacy', columns: ['donor_party_id', 'contact_party_id'] },
  { table: 'fundraising.declaration', columns: ['donor_party_id'] },
  { table: 'fundraising.claim_line', columns: ['donor_party_id'] },
  { table: 'fundraising.letter', columns: ['donor_party_id', 'person_id'] },
] as const;

const tables = places.map(({ table }) => table);

/** Moves the rows of one column from one party to the other. */
async function move(
  tx: Tx,
  table: string,
  column: string,
  { from, to }: { from: string; to: string },
  only?: readonly string[],
): Promise<string[]> {
  if (only?.length === 0) return [];
  let query = tx
    .$extendTables<Record<string, Record<string, string>>>()
    .updateTable(table)
    .set({ [column]: to })
    .where(column, '=', from);
  if (only !== undefined) query = query.where('id', 'in', [...only]);
  const rows = await query.returning('id').execute();
  return rows.map((row) => String(row['id']));
}

export const fundraisingRepoint: RepointParty<Tx> = {
  module: 'fundraising',
  async repoint(tx, { loserId, survivorId }) {
    const rows: RepointRow[] = [];
    for (const { table, columns } of places) {
      const moved = new Set<string>();
      for (const column of columns) {
        const ids = await move(tx, table, column, { from: loserId, to: survivorId });
        ids.forEach((id) => moved.add(id));
      }
      rows.push(...[...moved].map((rowId) => ({ table, rowId, change: 'repointed' as const })));
    }
    return { ok: true, rows };
  },
  async restore(tx, { loserId, survivorId, rows }) {
    const ids = restoreIds(rows, tables);
    if (ids === null) return { ok: false, conflict: 'module_refused' };
    let count = 0;
    for (const { table, columns } of places) {
      const moved = new Set<string>();
      for (const column of columns) {
        const back = await move(tx, table, column, { from: survivorId, to: loserId }, ids[table]);
        back.forEach((id) => moved.add(id));
      }
      count += moved.size;
    }
    return restoreResult(rows, count);
  },
};
