// SPDX-License-Identifier: AGPL-3.0-or-later
//
// finder's part of a party merge (ADR 0025): a funder that is one of two
// organisations is moved to the one that is kept, and so is somebody at a
// funder. Where that record is listed for the same funder
// already, the loser's row goes, as one funder lists a person once, and the
// one that stays is the main contact where either was.

import { moveRows } from '@pixel-scientists/db';
import {
  givesBack,
  type RepointInput,
  type RepointParty,
  type RepointResult,
} from '@pixel-scientists/party/contracts';

import { finderDb, type Tx } from './context.ts';

async function repoint(
  tx: Tx,
  { loserId, survivorId, kind }: RepointInput,
): Promise<RepointResult> {
  const db = finderDb(tx);
  if (kind === 'organisation') {
    const funders = await db
      .updateTable('finder.funder')
      .set({ organisation_id: survivorId })
      .where('organisation_id', '=', loserId)
      .returning('id')
      .execute();
    return {
      ok: true,
      rows: funders.map(({ id }) => ({
        table: 'finder.funder',
        rowId: id,
        change: 'repointed' as const,
      })),
    };
  }
  const table = 'finder.funder_contact';
  const gone = await db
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
    .returning(['gone.id', 'gone.funder_id', 'gone.is_main'])
    .execute();
  const main = gone.filter((row) => row.is_main).map((row) => row.funder_id);
  if (main.length > 0) {
    await db
      .updateTable(table)
      .set({ is_main: true })
      .where('person_id', '=', survivorId)
      .where('funder_id', 'in', main)
      .execute();
  }
  const moved = await db
    .updateTable(table)
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  return {
    ok: true,
    rows: [
      ...gone.map(({ id }) => ({ table, rowId: id, change: 'link_ended' as const })),
      ...moved.map(({ id }) => ({ table, rowId: id, change: 'repointed' as const })),
    ],
  };
}

/**
 * finder's entry in the registry the merge executor runs.
 * An unmerge refuses where both people were at one funder, since the merge
 * left it one of them.
 */
export const finderRepoint: RepointParty<Tx> = {
  module: 'finder',
  repoint,
  restore: givesBack(moveRows, {
    person: { 'finder.funder_contact': 'person_id' },
    organisation: { 'finder.funder': 'organisation_id' },
  }),
};
