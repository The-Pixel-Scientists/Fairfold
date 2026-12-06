// SPDX-License-Identifier: AGPL-3.0-or-later
//
// engage's part of a merge (ADR 0025), run in the merge's own transaction
// like every module's, whether or not engage is switched on for the tenant.
// The loser's deliveries move to the survivor, so the survivor's record
// shows every mailing either was sent. Where both were in the same mailing
// the loser's delivery stays with the loser: a delivery is never removed,
// and a mailing holds one for each person. The tenant is the transaction's,
// so it is not an argument.

import type { RepointInput, RepointParty, RepointResult } from '@pixel-scientists/party/contracts';

import { engageDb, type Tx } from './context.ts';

async function repoint(tx: Tx, { loserId, survivorId }: RepointInput): Promise<RepointResult> {
  const moved = await engageDb(tx)
    .updateTable('engage.delivery')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('engage.delivery as kept')
            .select('kept.id')
            .where('kept.person_id', '=', survivorId)
            .whereRef('kept.mailing_id', '=', 'engage.delivery.mailing_id'),
        ),
      ),
    )
    .returning('id')
    .execute();
  return {
    ok: true,
    rows: moved.map(({ id }) => ({ table: 'engage.delivery', rowId: id, change: 'repointed' })),
  };
}

/** engage's entry in the registry the merge executor runs. An unmerge is not built, so a restore always refuses. */
export const engageRepoint: RepointParty<Tx> = {
  module: 'engage',
  repoint,
  restore: () => Promise.resolve({ ok: false, conflict: 'module_refused' }),
};
