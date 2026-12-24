// SPDX-License-Identifier: AGPL-3.0-or-later
//
// volunteers' part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not the tool is switched on. A volunteer row that
// names the loser now names the survivor. Where both people volunteer, what
// the loser did moves under the survivor's row, which keeps the earlier
// first day, and the loser's empty row goes.
//
// Where the survivor already has what a row would give them, a part still
// open in the same role or a place on the same shift, the loser's row stays
// where it is, with the hours from that place: both were recorded, and
// choosing between them is not the merge's to do.

import { moveRows } from '@pixel-scientists/db';
import {
  givesBack,
  type RepointInput,
  type RepointParty,
  type RepointResult,
  type RepointRow,
} from '@pixel-scientists/party/contracts';

import { volunteersDb, type Tx } from './context.ts';

const repointed = (table: string, ids: readonly { id: string }[]): RepointRow[] =>
  ids.map(({ id }) => ({ table, rowId: id, change: 'repointed' }));

async function repoint(
  tx: Tx,
  { loserId, survivorId, kind }: RepointInput,
): Promise<RepointResult> {
  if (kind === 'organisation') return { ok: true, rows: [] };
  const db = volunteersDb(tx);
  const rows = await db
    .selectFrom('volunteers.volunteer')
    .select((eb) => [
      'id',
      'person_id',
      eb.cast<string>('since_on', 'text').as('since_on'),
      eb.cast<string | null>('left_on', 'text').as('left_on'),
    ])
    .where('person_id', 'in', [loserId, survivorId])
    .forUpdate()
    .execute();
  const loser = rows.find((row) => row.person_id === loserId);
  const survivor = rows.find((row) => row.person_id === survivorId);
  if (loser === undefined) return { ok: true, rows: [] };
  if (survivor === undefined) {
    const moved = await db
      .updateTable('volunteers.volunteer')
      .set({ person_id: survivorId })
      .where('id', '=', loser.id)
      .returning('id')
      .execute();
    return { ok: true, rows: repointed('volunteers.volunteer', moved) };
  }

  const to = { volunteer_id: survivor.id };
  const involvements = await db
    .updateTable('volunteers.involvement')
    .set(to)
    .where('volunteer_id', '=', loser.id)
    .where((eb) =>
      eb.or([
        eb('ended_on', 'is not', null),
        eb.not(
          eb.exists(
            eb
              .selectFrom('volunteers.involvement as kept')
              .select('kept.id')
              .whereRef('kept.role_id', '=', 'volunteers.involvement.role_id')
              .where('kept.volunteer_id', '=', survivor.id)
              .where('kept.ended_on', 'is', null),
          ),
        ),
      ]),
    )
    .returning('id')
    .execute();
  const evidence = await db
    .updateTable('volunteers.evidence')
    .set(to)
    .where('volunteer_id', '=', loser.id)
    .returning('id')
    .execute();
  const thanks = await db
    .updateTable('volunteers.thanks')
    .set(to)
    .where('volunteer_id', '=', loser.id)
    .returning('id')
    .execute();
  const bookings = await db
    .updateTable('volunteers.booking')
    .set(to)
    .where('volunteer_id', '=', loser.id)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('volunteers.booking as kept')
            .select('kept.id')
            .whereRef('kept.shift_id', '=', 'volunteers.booking.shift_id')
            .where('kept.volunteer_id', '=', survivor.id),
        ),
      ),
    )
    .returning('id')
    .execute();
  const hours = await db
    .updateTable('volunteers.hours')
    .set(to)
    .where('volunteer_id', '=', loser.id)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('volunteers.booking as stayed')
            .select('stayed.id')
            .whereRef('stayed.id', '=', 'volunteers.hours.booking_id')
            .where('stayed.volunteer_id', '=', loser.id),
        ),
      ),
    )
    .returning('id')
    .execute();
  const claims = await db
    .updateTable('volunteers.expense_claim')
    .set(to)
    .where('volunteer_id', '=', loser.id)
    .returning('id')
    .execute();
  const notices = await db
    .updateTable('volunteers.notice')
    .set(to)
    .where('volunteer_id', '=', loser.id)
    .returning('id')
    .execute();

  // Someone still volunteering under either record is still volunteering.
  const returned = survivor.left_on !== null && loser.left_on === null;
  if (returned || loser.since_on < survivor.since_on) {
    await db
      .updateTable('volunteers.volunteer')
      .set({
        ...(loser.since_on < survivor.since_on ? { since_on: loser.since_on } : {}),
        ...(returned ? { left_on: null, leaving_reason_id: null } : {}),
      })
      .where('id', '=', survivor.id)
      .execute();
  }
  await db
    .deleteFrom('volunteers.volunteer')
    .where('id', '=', loser.id)
    .where((eb) =>
      eb.not(
        eb.or(
          (['volunteers.involvement', 'volunteers.booking', 'volunteers.hours'] as const).map(
            (table) =>
              eb.exists(
                eb
                  .selectFrom(`${table as 'volunteers.booking'} as stayed`)
                  .select('stayed.id')
                  .where('stayed.volunteer_id', '=', loser.id),
              ),
          ),
        ),
      ),
    )
    .execute();
  return {
    ok: true,
    rows: [
      // Two rows became one, which an unmerge cannot take apart.
      { table: 'volunteers.volunteer', rowId: loser.id, change: 'link_ended' },
      ...repointed('volunteers.involvement', involvements),
      ...repointed('volunteers.evidence', evidence),
      ...repointed('volunteers.thanks', thanks),
      ...repointed('volunteers.booking', bookings),
      ...repointed('volunteers.hours', hours),
      ...repointed('volunteers.expense_claim', claims),
      ...repointed('volunteers.notice', notices),
    ],
  };
}

/**
 * volunteers' entry in the registry the merge executor runs.
 * An unmerge gives back a volunteer whose whole row moved. Where both people
 * volunteered, their records were joined, and it refuses.
 */
export const volunteersRepoint: RepointParty<Tx> = {
  module: 'volunteers',
  repoint,
  restore: givesBack(moveRows, { person: { 'volunteers.volunteer': 'person_id' } }),
};
