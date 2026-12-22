// SPDX-License-Identifier: AGPL-3.0-or-later
//
// passport's part of a person merge (ADR 0025), run in the merge's own
// transaction whether or not the tool is switched on for the tenant. The
// loser's places in the profile now name the survivor. Where both have an
// open place, the loser's stays where it is: both were recorded, and
// choosing between them is not the merge's to do. The tenant is the
// transaction's.

import type { RepointInput, RepointParty, RepointResult } from '@pixel-scientists/party/contracts';

import { passportDb, type Tx } from './context.ts';

async function repoint(
  tx: Tx,
  { loserId, survivorId, kind }: RepointInput,
): Promise<RepointResult> {
  if (kind === 'organisation') return { ok: true, rows: [] };
  const moved = await passportDb(tx)
    .updateTable('passport.profile_person')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .where((eb) =>
      eb.or([
        eb('ended_on', 'is not', null),
        eb.not(
          eb.exists(
            eb
              .selectFrom('passport.profile_person as kept')
              .select('kept.id')
              .where('kept.person_id', '=', survivorId)
              .where('kept.ended_on', 'is', null),
          ),
        ),
      ]),
    )
    .returning('id')
    .execute();
  return {
    ok: true,
    rows: moved.map(({ id }) => ({
      table: 'passport.profile_person',
      rowId: id,
      change: 'repointed' as const,
    })),
  };
}

/** passport's entry in the registry the merge executor runs. An unmerge is not built, so a restore always refuses. */
export const passportRepoint: RepointParty<Tx> = {
  module: 'passport',
  repoint,
  restore: () => Promise.resolve({ ok: false, conflict: 'module_refused' }),
};
