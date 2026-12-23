// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fund Accounting's part of a party merge (ADR 0025), run in the merge's
// own transaction whether or not the tool is switched on for the tenant. A
// fund whose donor is the loser now names the survivor, and nothing else
// about it changes. An unmerge gives back the funds the merge moved, and
// refuses where someone has changed a donor since.

import { restoreResult, type RepointParty } from '@pixel-scientists/party/contracts';

import { fundsDb, type Tx } from './context.ts';

export const fundsRepoint: RepointParty<Tx> = {
  module: 'funds',
  async repoint(tx, { loserId, survivorId }) {
    const moved = await fundsDb(tx)
      .updateTable('funds.fund')
      .set({ donor_party_id: survivorId })
      .where('donor_party_id', '=', loserId)
      .returning('id')
      .execute();
    return {
      ok: true,
      rows: moved.map(({ id }) => ({ table: 'funds.fund', rowId: id, change: 'repointed' })),
    };
  },
  async restore(tx, { loserId, survivorId, rows }) {
    if (rows.length === 0) return { ok: true, rows };
    const back = await fundsDb(tx)
      .updateTable('funds.fund')
      .set({ donor_party_id: loserId })
      .where('donor_party_id', '=', survivorId)
      .where(
        'id',
        'in',
        rows.map((row) => row.rowId),
      )
      .returning('id')
      .execute();
    return restoreResult(rows, back.length);
  },
};
