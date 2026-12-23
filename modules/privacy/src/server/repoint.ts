// SPDX-License-Identifier: AGPL-3.0-or-later
//
// privacy's part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not privacy is switched on for the tenant. The
// requests and legal holds that name the loser now name the survivor, and
// nothing else about them changes: a request's kind, dates, clock and outcome
// stay, so no deadline moves, and the survivor is held as the loser was. Only
// a person has either, so an organisation merge moves nothing. The tenant is the transaction's.

import {
  restoreIds,
  restoreResult,
  type RepointInput,
  type RepointParty,
  type RepointResult,
} from '@pixel-scientists/party/contracts';

import { privacyDb, type Tx } from './context.ts';

const TABLES = ['privacy.rights_request', 'privacy.legal_hold'] as const;

async function repoint(
  tx: Tx,
  { loserId, survivorId, kind }: RepointInput,
): Promise<RepointResult> {
  if (kind !== 'person') return { ok: true, rows: [] };
  const db = privacyDb(tx);
  const requests = await db
    .updateTable('privacy.rights_request')
    .set({ subject_person_id: survivorId })
    .where('subject_person_id', '=', loserId)
    .returning('id')
    .execute();
  const holds = await db
    .updateTable('privacy.legal_hold')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  const moved = (table: (typeof TABLES)[number], rows: readonly { id: string }[]) =>
    rows.map(({ id }) => ({ table, rowId: id, change: 'repointed' as const }));
  return {
    ok: true,
    rows: [...moved('privacy.rights_request', requests), ...moved('privacy.legal_hold', holds)],
  };
}

/** privacy's entry in the registry the merge executor runs. An unmerge moves the requests and holds back. */
export const privacyRepoint: RepointParty<Tx> = {
  module: 'privacy',
  repoint,
  async restore(tx, { loserId, survivorId, rows }) {
    const ids = restoreIds(rows, TABLES);
    if (ids === null) return { ok: false, conflict: 'module_refused' };
    const db = privacyDb(tx);
    const requests = ids['privacy.rights_request'];
    const holds = ids['privacy.legal_hold'];
    const back = [
      ...(requests.length === 0
        ? []
        : await db
            .updateTable('privacy.rights_request')
            .set({ subject_person_id: loserId })
            .where('id', 'in', requests)
            .where('subject_person_id', '=', survivorId)
            .returning('id')
            .execute()),
      ...(holds.length === 0
        ? []
        : await db
            .updateTable('privacy.legal_hold')
            .set({ person_id: loserId })
            .where('id', 'in', holds)
            .where('person_id', '=', survivorId)
            .returning('id')
            .execute()),
    ];
    return restoreResult(rows, back.length);
  },
};
