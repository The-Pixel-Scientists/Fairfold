// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not the tool is on. A proposed change names the
// party its record is, so it follows that party to the survivor, and an
// unmerge takes back exactly the rows the merge moved. A change still
// waiting on the merged record can no longer be made: its page says so.

import {
  restoreIds,
  restoreResult,
  type RepointParty,
  type RepointRow,
} from '@pixel-scientists/party/contracts';

import { connectDb, type Tx } from './context.ts';

const TABLE = 'connect.agent_proposal';

export const connectRepoint: RepointParty<Tx> = {
  module: 'connect',
  async repoint(tx, { loserId, survivorId }) {
    const moved = await connectDb(tx)
      .updateTable(TABLE)
      .set({ subject_party_id: survivorId })
      .where('subject_party_id', '=', loserId)
      .returning('id')
      .execute();
    const rows: RepointRow[] = moved.map(({ id }) => ({
      table: TABLE,
      rowId: id,
      change: 'repointed',
    }));
    return { ok: true, rows };
  },
  async restore(tx, { loserId, survivorId, rows }) {
    const ids = restoreIds(rows, [TABLE]);
    if (ids === null) return { ok: false, conflict: 'module_refused' };
    if (ids[TABLE].length === 0) return restoreResult(rows, 0);
    const back = await connectDb(tx)
      .updateTable(TABLE)
      .set({ subject_party_id: loserId })
      .where('id', 'in', ids[TABLE])
      .where('subject_party_id', '=', survivorId)
      .returning('id')
      .execute();
    return restoreResult(rows, back.length);
  },
};
