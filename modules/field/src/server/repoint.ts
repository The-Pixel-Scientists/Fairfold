// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not the tool is on. A packet and a submission name
// the party their record is about, so both follow the record to the
// survivor, and an unmerge takes back exactly the rows the merge moved.

import {
  restoreIds,
  restoreResult,
  type RepointParty,
  type RepointRow,
} from '@pixel-scientists/party/contracts';

import { fieldDb, type Tx } from './context.ts';

const TABLES = ['field.packet', 'field.submission'] as const;

export const fieldRepoint: RepointParty<Tx> = {
  module: 'field',
  async repoint(tx, { loserId, survivorId }) {
    const rows: RepointRow[] = [];
    for (const table of TABLES) {
      const moved = await fieldDb(tx)
        .updateTable(table)
        .set({ subject_party_id: survivorId })
        .where('subject_party_id', '=', loserId)
        .returning('id')
        .execute();
      rows.push(...moved.map(({ id }) => ({ table, rowId: id, change: 'repointed' as const })));
    }
    return { ok: true, rows };
  },
  async restore(tx, { loserId, survivorId, rows }) {
    const ids = restoreIds(rows, TABLES);
    if (ids === null) return { ok: false, conflict: 'module_refused' };
    let moved = 0;
    for (const table of TABLES) {
      if (ids[table].length === 0) continue;
      const back = await fieldDb(tx)
        .updateTable(table)
        .set({ subject_party_id: loserId })
        .where('id', 'in', ids[table])
        .where('subject_party_id', '=', survivorId)
        .returning('id')
        .execute();
      moved += back.length;
    }
    return restoreResult(rows, moved);
  },
};
