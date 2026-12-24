// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Activities' part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not the tool is switched on for the tenant: the
// partners, quotes, contracts and help that named the loser now name the
// survivor, on closed projects too. A partner row stays with the loser
// where the survivor already has that role on that project. An unmerge
// gives back what the merge moved, and refuses where any of it has moved
// again since.

import {
  restoreIds,
  restoreResult,
  type RepointParty,
  type RepointRow,
} from '@pixel-scientists/party/contracts';

import { dcaDb, type Tx } from './context.ts';

const tables = ['dca.partner', 'dca.quote', 'dca.contract', 'dca.support'] as const;

const repointed = (table: string, ids: readonly { id: string }[]): RepointRow[] =>
  ids.map(({ id }) => ({ table, rowId: id, change: 'repointed' }));

export const dcaRepoint: RepointParty<Tx> = {
  module: 'dca',
  async repoint(tx, { loserId, survivorId }) {
    const db = dcaDb(tx);
    const partners = await db
      .updateTable('dca.partner')
      .set({ party_id: survivorId })
      .where('party_id', '=', loserId)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('dca.partner as kept')
              .select('kept.id')
              .whereRef('kept.project_id', '=', 'dca.partner.project_id')
              .whereRef('kept.role_key', '=', 'dca.partner.role_key')
              .where('kept.party_id', '=', survivorId),
          ),
        ),
      )
      .returning('id')
      .execute();
    const quotes = await db
      .updateTable('dca.quote')
      .set({ supplier_party_id: survivorId })
      .where('supplier_party_id', '=', loserId)
      .returning('id')
      .execute();
    const contracts = await db
      .updateTable('dca.contract')
      .set({ supplier_party_id: survivorId })
      .where('supplier_party_id', '=', loserId)
      .returning('id')
      .execute();
    const support = await db
      .updateTable('dca.support')
      .set({ grantee_party_id: survivorId })
      .where('grantee_party_id', '=', loserId)
      .returning('id')
      .execute();
    return {
      ok: true,
      rows: [
        ...repointed('dca.partner', partners),
        ...repointed('dca.quote', quotes),
        ...repointed('dca.contract', contracts),
        ...repointed('dca.support', support),
      ],
    };
  },
  async restore(tx, { loserId, survivorId, rows }) {
    const ids = restoreIds(rows, tables);
    if (ids === null) return { ok: false, conflict: 'module_refused' };
    const db = dcaDb(tx);
    let moved = 0;
    if (ids['dca.partner'].length > 0) {
      const back = await db
        .updateTable('dca.partner')
        .set({ party_id: loserId })
        .where('party_id', '=', survivorId)
        .where('id', 'in', ids['dca.partner'])
        .returning('id')
        .execute();
      moved += back.length;
    }
    for (const table of ['dca.quote', 'dca.contract'] as const) {
      if (ids[table].length === 0) continue;
      const back = await db
        .updateTable(table)
        .set({ supplier_party_id: loserId })
        .where('supplier_party_id', '=', survivorId)
        .where('id', 'in', ids[table])
        .returning('id')
        .execute();
      moved += back.length;
    }
    if (ids['dca.support'].length > 0) {
      const back = await db
        .updateTable('dca.support')
        .set({ grantee_party_id: loserId })
        .where('grantee_party_id', '=', survivorId)
        .where('id', 'in', ids['dca.support'])
        .returning('id')
        .execute();
      moved += back.length;
    }
    return restoreResult(rows, moved);
  },
};
