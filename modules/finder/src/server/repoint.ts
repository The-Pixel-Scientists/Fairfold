// SPDX-License-Identifier: AGPL-3.0-or-later
//
// finder's part of a party merge (ADR 0025): somebody at a funder is moved to
// the record that is kept. Where that record is listed for the same funder
// already, the loser's row goes, as one funder lists a person once.

import type { RepointInput, RepointParty, RepointResult } from '@pixel-scientists/party/contracts';

import { finderDb, type Tx } from './context.ts';

async function repoint(
  tx: Tx,
  { loserId, survivorId, kind }: RepointInput,
): Promise<RepointResult> {
  if (kind === 'organisation') return { ok: true, rows: [] };
  const db = finderDb(tx);
  const table = 'finder.funder_contact';
  await db
    .deleteFrom(`${table} as gone`)
    .where('gone.person_id', '=', loserId)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom(`${table} as kept`)
          .select('kept.id')
          .whereRef('kept.funder_id', '=', 'gone.funder_id')
          .where('kept.person_id', '=', survivorId),
      ),
    )
    .execute();
  const moved = await db
    .updateTable(table)
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  return {
    ok: true,
    rows: moved.map(({ id }) => ({ table, rowId: id, change: 'repointed' as const })),
  };
}

/** finder's entry in the registry the merge executor runs. An unmerge is not built, so a restore always refuses. */
export const finderRepoint: RepointParty<Tx> = {
  module: 'finder',
  repoint,
  restore: () => Promise.resolve({ ok: false, conflict: 'module_refused' }),
};
