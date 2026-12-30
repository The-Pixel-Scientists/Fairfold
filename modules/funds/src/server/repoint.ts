// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fund Accounting's part of a party merge (ADR 0025), run in the merge's
// own transaction whether or not the tool is switched on for the tenant. A
// fund whose donor is the loser now names the survivor, as does what they
// said about an award, and nothing else about either changes. An unmerge
// gives back what the merge moved, and refuses where someone has changed a
// donor since.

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
    const views = await fundsDb(tx)
      .updateTable('funds.donor_view')
      .set({ donor_party_id: survivorId })
      .where('donor_party_id', '=', loserId)
      .returning('id')
      .execute();
    return {
      ok: true,
      rows: [
        ...moved.map(({ id }) => ({
          table: 'funds.fund',
          rowId: id,
          change: 'repointed' as const,
        })),
        ...views.map(({ id }) => ({
          table: 'funds.donor_view',
          rowId: id,
          change: 'repointed' as const,
        })),
      ],
    };
  },
  async restore(tx, { loserId, survivorId, rows }) {
    if (rows.length === 0) return { ok: true, rows };
    let back = 0;
    for (const table of ['funds.fund', 'funds.donor_view'] as const) {
      const ids = rows.filter((row) => row.table === table).map((row) => row.rowId);
      if (ids.length === 0) continue;
      const restored = await fundsDb(tx)
        .updateTable(table)
        .set({ donor_party_id: loserId })
        .where('donor_party_id', '=', survivorId)
        .where('id', 'in', ids)
        .returning('id')
        .execute();
      back += restored.length;
    }
    return restoreResult(rows, back);
  },
};
