// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The assure module's part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not assure is switched on for the tenant. Working
// references move to the survivor: an organisation's monitoring visits and a
// person's place as a visit attendee. A person is an attendee of a visit once,
// so an attendee row for a visit the survivor already attends stays on the
// loser, which erasure and subject access still reach through the merge set.
// Records of what happened keep the party they were written with: lookups,
// officers, screening runs, matches and match decisions never move (migration
// 0125). The tenant is the transaction's.
//
// A duplicate flag's id is derived from its two parties, so a flag never
// moves. `closeMergedFlags` closes the open flags naming the loser as merged,
// and the survivor's own flags are raised afresh when listed. It needs the
// merging member, which the contract's re-point is not given, so the caller
// that has the request runs it after the merge, in the same transaction.

import {
  restoreIds,
  restoreResult,
  type RepointParty,
  type RepointRow,
} from '@pixel-scientists/party/contracts';

import { assureDb, type Tx } from './checklists/context.ts';

const repointed = (table: string, ids: readonly { id: string }[]): RepointRow[] =>
  ids.map(({ id }) => ({ table, rowId: id, change: 'repointed' }));

export const assureRepoint: RepointParty<Tx> = {
  module: 'assure',
  async repoint(tx, { loserId, survivorId, kind }) {
    const db = assureDb(tx);
    if (kind === 'organisation') {
      const visits = await db
        .updateTable('assure.monitoring_visit')
        .set({ organisation_id: survivorId })
        .where('organisation_id', '=', loserId)
        .returning('id')
        .execute();
      return { ok: true, rows: repointed('assure.monitoring_visit', visits) };
    }
    const attendees = await db
      .updateTable('assure.visit_attendee')
      .set({ person_id: survivorId })
      .where('person_id', '=', loserId)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('assure.visit_attendee as kept')
              .select('kept.id')
              .whereRef('kept.visit_id', '=', 'assure.visit_attendee.visit_id')
              .where('kept.person_id', '=', survivorId),
          ),
        ),
      )
      .returning('id')
      .execute();
    return { ok: true, rows: repointed('assure.visit_attendee', attendees) };
  },
  /** An unmerge moves visits and attendees back. Flags the merge closed stay closed. */
  async restore(tx, { loserId, survivorId, rows }) {
    const ids = restoreIds(rows, ['assure.monitoring_visit', 'assure.visit_attendee']);
    if (ids === null) return { ok: false, conflict: 'module_refused' };
    const db = assureDb(tx);
    let moved = 0;
    if (ids['assure.monitoring_visit'].length > 0) {
      const back = await db
        .updateTable('assure.monitoring_visit')
        .set({ organisation_id: loserId })
        .where('id', 'in', ids['assure.monitoring_visit'])
        .where('organisation_id', '=', survivorId)
        .returning('id')
        .execute();
      moved += back.length;
    }
    if (ids['assure.visit_attendee'].length > 0) {
      const back = await db
        .updateTable('assure.visit_attendee')
        .set({ person_id: loserId })
        .where('id', 'in', ids['assure.visit_attendee'])
        .where('person_id', '=', survivorId)
        .returning('id')
        .execute();
      moved += back.length;
    }
    return restoreResult(rows, moved);
  },
};

/** Closes every open flag naming the loser as merged, by the merging member, and returns the ids it closed. */
export async function closeMergedFlags(
  tx: Tx,
  loserId: string,
  member: string,
): Promise<readonly string[]> {
  const closed = await assureDb(tx)
    .updateTable('assure.duplicate_flag')
    .set({ dismiss_reason: 'merged', dismissed_by: member, updated_by: member })
    .where((eb) => eb.or([eb('party_id', '=', loserId), eb('other_party_id', '=', loserId)]))
    .where('dismissed_by', 'is', null)
    .returning('id')
    .execute();
  return closed.map(({ id }) => id);
}

/**
 * Reopens the flags an undone merge had closed, of those given, as the
 * member undoing it. A flag dismissed for any other reason stays dismissed.
 */
export async function reopenMergedFlags(
  tx: Tx,
  flagIds: readonly string[],
  member: string,
): Promise<readonly string[]> {
  if (flagIds.length === 0) return [];
  const reopened = await assureDb(tx)
    .updateTable('assure.duplicate_flag')
    .set({ dismiss_reason: null, dismissed_by: null, updated_by: member })
    .where('id', 'in', [...flagIds])
    .where('dismiss_reason', '=', 'merged')
    .returning('id')
    .execute();
  return reopened.map(({ id }) => id);
}
