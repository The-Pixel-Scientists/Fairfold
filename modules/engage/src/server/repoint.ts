// SPDX-License-Identifier: AGPL-3.0-or-later
//
// engage's part of a merge (ADR 0025), run in the merge's own transaction
// like every module's, whether or not engage is switched on for the tenant.
// The loser's deliveries move to the survivor, so the survivor's record
// shows every mailing either was sent. Where both were in the same mailing
// the loser's delivery stays with the loser: a delivery is never removed,
// and a mailing holds one for each person. The loser's story consents move
// the same way, so a story the survivor agreed to keeps its consent; where
// both are recorded against one story the loser's stays with the loser, and
// a merged-away person's consent no longer holds. A person's part in an event moves the same way,
// and so does the organisation someone came to an event for. The tenant is the
// transaction's, so it is not an argument.

import { moveRows } from '@pixel-scientists/db';
import {
  givesBack,
  type RepointInput,
  type RepointParty,
  type RepointResult,
} from '@pixel-scientists/party/contracts';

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
  const consents = await engageDb(tx)
    .updateTable('engage.story_consent')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('engage.story_consent as kept')
            .select('kept.id')
            .where('kept.person_id', '=', survivorId)
            .whereRef('kept.story_id', '=', 'engage.story_consent.story_id'),
        ),
      ),
    )
    .returning('id')
    .execute();
  // A person at both events keeps the survivor's row; the loser's stays with the loser.
  const attendees = await engageDb(tx)
    .updateTable('engage.event_attendee')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('engage.event_attendee as kept')
            .select('kept.id')
            .where('kept.person_id', '=', survivorId)
            .whereRef('kept.event_id', '=', 'engage.event_attendee.event_id'),
        ),
      ),
    )
    .returning('id')
    .execute();
  // An address sent to the mailing service moves with its person, so that their
  // consent and their erasure still reach it (ADR 0131). Someone may have several.
  const servicePeople = await engageDb(tx)
    .updateTable('engage.service_person')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  // The organisation someone came for moves with an organisation merge.
  const organisations = await engageDb(tx)
    .updateTable('engage.event_attendee')
    .set({ organisation_id: survivorId })
    .where('organisation_id', '=', loserId)
    .returning('id')
    .execute();
  return {
    ok: true,
    rows: [
      ...moved.map(({ id }) => ({
        table: 'engage.delivery',
        rowId: id,
        change: 'repointed' as const,
      })),
      ...consents.map(({ id }) => ({
        table: 'engage.story_consent',
        rowId: id,
        change: 'repointed' as const,
      })),
      ...[...attendees, ...organisations].map(({ id }) => ({
        table: 'engage.event_attendee',
        rowId: id,
        change: 'repointed' as const,
      })),
      ...servicePeople.map(({ id }) => ({
        table: 'engage.service_person',
        rowId: id,
        change: 'repointed' as const,
      })),
    ],
  };
}

/** engage's entry in the registry the merge executor runs. */
export const engageRepoint: RepointParty<Tx> = {
  module: 'engage',
  repoint,
  restore: givesBack(moveRows, {
    person: {
      'engage.delivery': 'person_id',
      'engage.story_consent': 'person_id',
      'engage.event_attendee': 'person_id',
      'engage.service_person': 'person_id',
    },
    organisation: { 'engage.event_attendee': 'organisation_id' },
  }),
};
