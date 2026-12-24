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

/**
 * Each column that names a party, and what a merge records its rows as. The
 * second column of a table has a name of its own: a legacy can name one
 * person as its donor and the other as its contact, and once both are the
 * survivor only the record says which of them an unmerge gives back.
 */
const places = [
  { as: 'fundraising.gift', table: 'fundraising.gift', column: 'donor_party_id' },
  { as: 'fundraising.promise', table: 'fundraising.promise', column: 'donor_party_id' },
  { as: 'fundraising.ask', table: 'fundraising.ask', column: 'party_id' },
  { as: 'fundraising.legacy', table: 'fundraising.legacy', column: 'donor_party_id' },
  { as: 'fundraising.legacy_contact', table: 'fundraising.legacy', column: 'contact_party_id' },
  { as: 'fundraising.declaration', table: 'fundraising.declaration', column: 'donor_party_id' },
  { as: 'fundraising.claim_line', table: 'fundraising.claim_line', column: 'donor_party_id' },
  { as: 'fundraising.letter', table: 'fundraising.letter', column: 'donor_party_id' },
  { as: 'fundraising.letter_person', table: 'fundraising.letter', column: 'person_id' },
] as const;

const names = places.map((place) => place.as);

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
  return rows.map(({ id }) => id);
}

export const fundraisingRepoint: RepointParty<Tx> = {
  module: 'fundraising',
  async repoint(tx, { loserId, survivorId }) {
    const rows: RepointRow[] = [];
    for (const { as, table, column } of places) {
      const moved = await move(tx, table, column, { from: loserId, to: survivorId });
      rows.push(...moved.map((rowId) => ({ table: as, rowId, change: 'repointed' as const })));
    }
    return { ok: true, rows };
  },
  async restore(tx, { loserId, survivorId, rows }) {
    const ids = restoreIds(rows, names);
    if (ids === null) return { ok: false, conflict: 'module_refused' };
    let count = 0;
    for (const { as, table, column } of places) {
      const back = await move(tx, table, column, { from: survivorId, to: loserId }, ids[as]);
      count += back.length;
    }
    return restoreResult(rows, count);
  },
};
