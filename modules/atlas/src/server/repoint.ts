// SPDX-License-Identifier: AGPL-3.0-or-later
//
// atlas's part of a party merge (ADR 0025): what was said about published
// recipients follows the organisation to the record that is kept. Where both
// records had an answer for the same recipient, the kept record's stands and
// the other goes, since one organisation holds one answer for each.

import { moveRows } from '@pixel-scientists/db';
import {
  givesBack,
  type RepointInput,
  type RepointParty,
  type RepointResult,
} from '@pixel-scientists/party/contracts';

import { atlasDb, type Tx } from './context.ts';

const table = 'atlas.recipient_match';

async function repoint(
  tx: Tx,
  { loserId, survivorId, kind }: RepointInput,
): Promise<RepointResult> {
  if (kind !== 'organisation') return { ok: true, rows: [] };
  const db = atlasDb(tx);
  const gone = await db
    .deleteFrom(`${table} as gone`)
    .where('gone.organisation_id', '=', loserId)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom(`${table} as kept`)
          .select('kept.id')
          .where('kept.organisation_id', '=', survivorId)
          .whereRef('kept.recipient_ref', 'is not distinct from', 'gone.recipient_ref')
          .whereRef('kept.recipient_key', 'is not distinct from', 'gone.recipient_key'),
      ),
    )
    .returning('gone.id')
    .execute();
  const moved = await db
    .updateTable(table)
    .set({ organisation_id: survivorId })
    .where('organisation_id', '=', loserId)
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

/** atlas's entry in the registry the merge executor runs. */
export const atlasRepoint: RepointParty<Tx> = {
  module: 'atlas',
  repoint,
  restore: givesBack(moveRows, {
    organisation: { [table]: 'organisation_id' },
  }),
};
