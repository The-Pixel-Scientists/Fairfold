// SPDX-License-Identifier: AGPL-3.0-or-later
//
// people's part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not the tool is switched on. An application that
// names the loser now names the survivor. Where both have an open
// application for the same job, the loser's stays where it is: both were
// made, and choosing between them is not the merge's to do.

import { moveRows } from '@pixel-scientists/db';
import {
  givesBack,
  type RepointInput,
  type RepointParty,
  type RepointResult,
} from '@pixel-scientists/party/contracts';

import { peopleDb, type Tx } from './context.ts';

async function repoint(
  tx: Tx,
  { loserId, survivorId, kind }: RepointInput,
): Promise<RepointResult> {
  if (kind === 'organisation') return { ok: true, rows: [] };
  const moved = await peopleDb(tx)
    .updateTable('people.candidate')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .where((eb) =>
      eb.or([
        eb('ended_at', 'is not', null),
        eb.not(
          eb.exists(
            eb
              .selectFrom('people.candidate as kept')
              .select('kept.id')
              .whereRef('kept.vacancy_id', '=', 'people.candidate.vacancy_id')
              .where('kept.person_id', '=', survivorId)
              .where('kept.ended_at', 'is', null),
          ),
        ),
      ]),
    )
    .returning('id')
    .execute();
  return {
    ok: true,
    rows: moved.map(({ id }) => ({ table: 'people.candidate', rowId: id, change: 'repointed' })),
  };
}

/** people's entry in the registry the merge executor runs. */
export const peopleRepoint: RepointParty<Tx> = {
  module: 'people',
  repoint,
  restore: givesBack(moveRows, { person: { 'people.candidate': 'person_id' } }),
};
