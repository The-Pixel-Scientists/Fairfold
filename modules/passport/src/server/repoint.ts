// SPDX-License-Identifier: AGPL-3.0-or-later
//
// passport's part of a merge (ADR 0025), run in the merge's own
// transaction whether or not the tool is switched on for the tenant. The
// loser's places in the profile, in what was shared and in the copies
// matched to them now name the survivor; the names and roles stay as they
// were that day. Where both have an open place in the profile, the loser's
// stays where it is: both were recorded, and choosing between them is not
// the merge's to do. A merged organisation takes the funder's requests to
// it along. The tenant is the transaction's.

import { moveRows } from '@pixel-scientists/db';
import {
  givesBack,
  type RepointInput,
  type RepointParty,
  type RepointResult,
} from '@pixel-scientists/party/contracts';

import { passportDb, type Tx } from './context.ts';

async function repointPerson(tx: Tx, loserId: string, survivorId: string) {
  const db = passportDb(tx);
  const places = await db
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
  const moved = places.map(({ id }) => ({ table: 'passport.profile_person', id }));
  for (const table of ['passport.share_person', 'passport.received_person'] as const) {
    const rows = await db
      .updateTable(table)
      .set({ person_id: survivorId })
      .where('person_id', '=', loserId)
      .returning('id')
      .execute();
    moved.push(...rows.map(({ id }) => ({ table, id })));
  }
  return moved;
}

async function repointOrganisation(tx: Tx, loserId: string, survivorId: string) {
  const table = 'passport.profile_request';
  const rows = await passportDb(tx)
    .updateTable(table)
    .set({ organisation_id: survivorId })
    .where('organisation_id', '=', loserId)
    .returning('id')
    .execute();
  return rows.map(({ id }) => ({ table, id }));
}

async function repoint(
  tx: Tx,
  { loserId, survivorId, kind }: RepointInput,
): Promise<RepointResult> {
  const moved = await (kind === 'organisation' ? repointOrganisation : repointPerson)(
    tx,
    loserId,
    survivorId,
  );
  return {
    ok: true,
    rows: moved.map(({ table, id }) => ({ table, rowId: id, change: 'repointed' as const })),
  };
}

/** passport's entry in the registry the merge executor runs. */
export const passportRepoint: RepointParty<Tx> = {
  module: 'passport',
  repoint,
  restore: givesBack(moveRows, {
    person: {
      'passport.profile_person': 'person_id',
      'passport.share_person': 'person_id',
      'passport.received_person': 'person_id',
    },
    organisation: { 'passport.profile_request': 'organisation_id' },
  }),
};
