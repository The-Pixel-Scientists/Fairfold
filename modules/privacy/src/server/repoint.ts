// SPDX-License-Identifier: AGPL-3.0-or-later
//
// privacy's part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not privacy is switched on for the tenant. The
// requests that name the loser as their subject now name the survivor, and
// nothing else about a request changes: its kind, dates, clock and outcome
// stay, so no deadline moves. Only a person is the subject of a request, so an
// organisation merge moves nothing. The tenant is the transaction's.

import {
  restoreIds,
  restoreResult,
  type RepointInput,
  type RepointParty,
  type RepointResult,
} from '@pixel-scientists/party/contracts';

import { privacyDb, type Tx } from './context.ts';

async function repoint(
  tx: Tx,
  { loserId, survivorId, kind }: RepointInput,
): Promise<RepointResult> {
  if (kind !== 'person') return { ok: true, rows: [] };
  const requests = await privacyDb(tx)
    .updateTable('privacy.rights_request')
    .set({ subject_person_id: survivorId })
    .where('subject_person_id', '=', loserId)
    .returning('id')
    .execute();
  return {
    ok: true,
    rows: requests.map(({ id }) => ({
      table: 'privacy.rights_request',
      rowId: id,
      change: 'repointed' as const,
    })),
  };
}

/** privacy's entry in the registry the merge executor runs. An unmerge moves the requests back. */
export const privacyRepoint: RepointParty<Tx> = {
  module: 'privacy',
  repoint,
  async restore(tx, { loserId, survivorId, rows }) {
    const ids = restoreIds(rows, ['privacy.rights_request']);
    if (ids === null) return { ok: false, conflict: 'module_refused' };
    const back = await privacyDb(tx)
      .updateTable('privacy.rights_request')
      .set({ subject_person_id: loserId })
      .where('id', 'in', ids['privacy.rights_request'])
      .where('subject_person_id', '=', survivorId)
      .returning('id')
      .execute();
    return restoreResult(rows, back.length);
  },
};
