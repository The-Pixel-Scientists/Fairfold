// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The volunteers module's contribution to erasure (ADR 0016, ADR 0027):
// everything anybody wrote about an erased person, and every message they
// wrote, is cleared. What stays is ids, days, codes, times and amounts, the
// organisation's record of who helped and what it paid; with the party
// erased, they name nobody. What was still open ends, so an erased person
// is on nobody's list of volunteers, rota or reminders.
//
// A receipt's file is erased through app.erase_file() (ADR 0030), and its link
// to the claim stays.
//
// It runs as the erasure job, after the party module's contribution. The
// worker holds the right to write those columns and no other (migrations
// 0410 and 0411), and the database refuses any other change to a row about
// an erased person. A party that party.is_erased() does not call erased in
// this transaction's tenant is skipped. It runs whether or not the tool is
// switched on, and a repeat clears nothing further.

import { funderToday } from '@pixel-scientists/db';
import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';
import { fileErasureRequest } from '@pixel-scientists/party/server';

import { volunteersDb, type Tx } from './context.ts';

async function isErased(tx: Tx, partyId: string): Promise<boolean> {
  const { erased } = await tx
    .selectNoFrom((eb) =>
      eb
        .fn<boolean>('party.is_erased', [
          eb.fn<string>('app.current_tenant_id', []),
          eb.cast<string>(eb.val(partyId), 'uuid'),
        ])
        .as('erased'),
    )
    .executeTakeFirstOrThrow();
  return erased;
}

/** Erases the files of every receipt with the volunteer's claims. */
async function eraseReceipts(tx: Tx, partyId: string, volunteerId: string): Promise<number> {
  const files = await volunteersDb(tx)
    .selectFrom('volunteers.receipt as r')
    .innerJoin('volunteers.expense_claim as c', 'c.id', 'r.claim_id')
    .select('r.file_id')
    .where('c.volunteer_id', '=', volunteerId)
    .orderBy('r.file_id')
    .execute();
  if (files.length === 0) return 0;
  const requestId = await fileErasureRequest(tx, [partyId]);
  let erased = 0;
  for (const { file_id } of files) {
    const { done } = await tx
      .selectNoFrom((eb) =>
        eb.fn<boolean>('app.erase_file', [eb.val(file_id), eb.val(requestId)]).as('done'),
      )
      .executeTakeFirstOrThrow();
    if (done) erased++;
  }
  return erased;
}

const COUNTED = [
  'volunteers.volunteer',
  'volunteers.involvement',
  'volunteers.stage_move',
  'volunteers.evidence',
  'volunteers.thanks',
  'volunteers.booking',
  'volunteers.hours',
  'volunteers.expense_claim',
  'volunteers.expense_item',
  'app.file',
] as const;

export const volunteersErasure: ErasureContribution<'volunteers', Tx> = {
  module: 'volunteers',
  async erase(tx, subjects) {
    const db = volunteersDb(tx);
    const cleared: Record<(typeof COUNTED)[number], number> = Object.fromEntries(
      COUNTED.map((table) => [table, 0]),
    ) as Record<(typeof COUNTED)[number], number>;
    const now = new Date();
    for (const { partyId } of subjects) {
      if (!(await isErased(tx, partyId))) continue;
      const volunteer = await db
        .selectFrom('volunteers.volunteer')
        .select('id')
        .where('person_id', '=', partyId)
        .executeTakeFirst();
      if (volunteer === undefined) continue;
      const today = await funderToday(tx, now);
      const { id } = volunteer;
      const count = (table: (typeof COUNTED)[number], rows: readonly unknown[]) => {
        cleared[table] += rows.length;
      };

      count(
        'volunteers.volunteer',
        await db
          .updateTable('volunteers.volunteer')
          .set((eb) => ({
            note: '',
            left_on: eb.fn.coalesce(
              'left_on',
              eb.fn<string>('greatest', ['since_on', eb.cast<string>(eb.val(today), 'date')]),
            ),
          }))
          .where('id', '=', id)
          .where((eb) => eb.or([eb('note', '<>', ''), eb('left_on', 'is', null)]))
          .returning('id')
          .execute(),
      );
      count(
        'volunteers.involvement',
        await db
          .updateTable('volunteers.involvement')
          .set((eb) => ({
            message: '',
            ended_on: eb.fn.coalesce(
              'ended_on',
              eb.fn<string>('greatest', ['started_on', eb.cast<string>(eb.val(today), 'date')]),
            ),
          }))
          .where('volunteer_id', '=', id)
          .where((eb) => eb.or([eb('message', '<>', ''), eb('ended_on', 'is', null)]))
          .returning('id')
          .execute(),
      );
      count(
        'volunteers.stage_move',
        await db
          .updateTable('volunteers.stage_move')
          .set({ note: '' })
          .where('involvement_id', 'in', (eb) =>
            eb
              .selectFrom('volunteers.involvement')
              .select('volunteers.involvement.id')
              .where('volunteer_id', '=', id),
          )
          .where('note', '<>', '')
          .returning('id')
          .execute(),
      );
      count(
        'volunteers.evidence',
        await db
          .updateTable('volunteers.evidence')
          .set({ detail: '' })
          .where('volunteer_id', '=', id)
          .where('detail', '<>', '')
          .returning('id')
          .execute(),
      );
      count(
        'volunteers.thanks',
        await db
          .updateTable('volunteers.thanks')
          .set({ message: '' })
          .where('volunteer_id', '=', id)
          .where('message', '<>', '')
          .returning('id')
          .execute(),
      );
      count(
        'volunteers.booking',
        await db
          .updateTable('volunteers.booking')
          .set({ status: 'cancelled' })
          .where('volunteer_id', '=', id)
          .where('status', '=', 'booked')
          .where('shift_id', 'in', (eb) =>
            eb
              .selectFrom('volunteers.shift')
              .select('volunteers.shift.id')
              .where('starts_at', '>', now),
          )
          .returning('id')
          .execute(),
      );
      count(
        'volunteers.hours',
        await db
          .updateTable('volunteers.hours')
          .set({ note: '', return_note: '' })
          .where('volunteer_id', '=', id)
          .where((eb) => eb.or([eb('note', '<>', ''), eb('return_note', '<>', '')]))
          .returning('id')
          .execute(),
      );
      count(
        'volunteers.expense_claim',
        await db
          .updateTable('volunteers.expense_claim')
          .set({ note: '', return_note: '' })
          .where('volunteer_id', '=', id)
          .where((eb) => eb.or([eb('note', '<>', ''), eb('return_note', '<>', '')]))
          .returning('id')
          .execute(),
      );
      count(
        'volunteers.expense_item',
        await db
          .updateTable('volunteers.expense_item')
          .set({ detail: '' })
          .where('claim_id', 'in', (eb) =>
            eb
              .selectFrom('volunteers.expense_claim')
              .select('volunteers.expense_claim.id')
              .where('volunteer_id', '=', id),
          )
          .where('detail', '<>', '')
          .returning('id')
          .execute(),
      );
      cleared['app.file'] += await eraseReceipts(tx, partyId, id);
    }
    return cleared;
  },
};
