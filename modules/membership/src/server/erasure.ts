// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The membership module's contribution to erasure (ADR 0016, ADR 0027):
// everything anybody wrote about an erased member, and everything they
// wrote, is cleared, their evidence is deleted, and they come out of the
// directory. What stays is ids, days, codes and amounts, the organisation's
// record of who was a member and what was paid; with the party erased, they
// name nobody. What was still open ends: their membership, an application,
// an amount they owed and a place at an event to come.
//
// It runs as the erasure job, after the party module's contribution. The
// worker holds the right to write those columns and no other (migrations
// 0448 to 0450), and the database refuses any other change to a row about an
// erased member. A party that party.is_erased() does not call erased in this
// transaction's tenant is skipped. It runs whether or not the tool is
// switched on, and a repeat clears nothing further.

import { funderToday } from '@pixel-scientists/db';
import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';

import { membershipDb, type MembershipDependencies, type Tx } from './context.ts';
import { eventReads, eventRows, isOver } from './event-reads.ts';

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

const COUNTED = [
  'membership.member',
  'membership.application',
  'membership.charge',
  'membership.payment',
  'membership.booking',
  'membership.plan',
  'membership.goal',
  'membership.activity',
  'membership.evidence',
  'membership.review_member',
  'membership.directory_entry',
] as const;

type Counted = (typeof COUNTED)[number];

/** Clearing reads the shared record of events, to leave places at past ones as they were. */
export function membershipErasure(
  deps: Pick<MembershipDependencies, 'events'>,
): ErasureContribution<'membership', Tx> {
  /** Clears one member's rows, and says how many of each changed. */
  async function clear(tx: Tx, memberId: string, today: string): Promise<Record<Counted, number>> {
    const db = membershipDb(tx);
    const member = await db
      .updateTable('membership.member')
      .set({ note: '' })
      .where('id', '=', memberId)
      .where('note', '<>', '')
      .returning('id')
      .execute();
    const ended = await db
      .updateTable('membership.member')
      .set((eb) => ({
        status: 'left',
        ended_on: eb.fn.coalesce(
          'ended_on',
          eb.fn<string>('greatest', ['joined_on', eb.cast<string>(eb.val(today), 'date')]),
        ),
      }))
      .where('id', '=', memberId)
      .where('status', 'in', ['applying', 'member'])
      .returning('id')
      .execute();
    const applications = await db
      .updateTable('membership.application')
      .set({ message: '', response_id: null, decision_words: '' })
      .where('member_id', '=', memberId)
      .where((eb) =>
        eb.or([
          eb('message', '<>', ''),
          eb('response_id', 'is not', null),
          eb('decision_words', '<>', ''),
        ]),
      )
      .returning('id')
      .execute();
    await db
      .updateTable('membership.application')
      .set((eb) => ({ status: 'withdrawn', decided_at: eb.fn<Date>('now', []) }))
      .where('member_id', '=', memberId)
      .where('status', 'in', ['waiting', 'asked'])
      .execute();
    const charges = await db
      .updateTable('membership.charge')
      .set({ words: '' })
      .where('member_id', '=', memberId)
      .where('words', '<>', '')
      .returning('id')
      .execute();
    await db
      .updateTable('membership.charge')
      .set({ status: 'cancelled', settled_on: today })
      .where('member_id', '=', memberId)
      .where('status', '=', 'open')
      .execute();
    const payments = await db
      .updateTable('membership.payment')
      .set({ reference: '' })
      .where('charge_id', 'in', (eb) =>
        eb
          .selectFrom('membership.charge')
          .select('membership.charge.id')
          .where('member_id', '=', memberId),
      )
      .where('reference', '<>', '')
      .returning('id')
      .execute();
    const plans = await db
      .updateTable('membership.plan')
      .set({ aims: '', looking_back: '' })
      .where('member_id', '=', memberId)
      .where((eb) => eb.or([eb('aims', '<>', ''), eb('looking_back', '<>', '')]))
      .returning('id')
      .execute();
    const goals = await db
      .updateTable('membership.goal')
      .set({ words: '', how: '', came_of_it: '' })
      .where('member_id', '=', memberId)
      .where((eb) =>
        eb.or([eb('words', '<>', ''), eb('how', '<>', ''), eb('came_of_it', '<>', '')]),
      )
      .returning('id')
      .execute();
    const activities = await db
      .updateTable('membership.activity')
      .set({ title: '', learned: '' })
      .where('member_id', '=', memberId)
      .where((eb) => eb.or([eb('title', '<>', ''), eb('learned', '<>', '')]))
      .returning('id')
      .execute();
    const { files } = await tx
      .selectNoFrom((eb) =>
        eb.fn<number>('membership.erase_evidence', [eb.cast(eb.val(memberId), 'uuid')]).as('files'),
      )
      .executeTakeFirstOrThrow();
    const reviews = await db
      .updateTable('membership.review_member')
      .set({ answer: '', note: '' })
      .where('member_id', '=', memberId)
      .where((eb) => eb.or([eb('answer', '<>', ''), eb('note', '<>', '')]))
      .returning('id')
      .execute();
    const entries = await db
      .deleteFrom('membership.directory_entry')
      .where('member_id', '=', memberId)
      .returning('id')
      .execute();
    return {
      'membership.member': new Set([...member, ...ended].map((row) => row.id)).size,
      'membership.application': applications.length,
      'membership.charge': charges.length,
      'membership.payment': payments.length,
      'membership.booking': await giveUpPlaces(tx, 'member_id', memberId, today),
      'membership.plan': plans.length,
      'membership.goal': goals.length,
      'membership.activity': activities.length,
      'membership.evidence': files,
      'membership.review_member': reviews.length,
      'membership.directory_entry': entries.length,
    };
  }

  /**
   * Gives up places at events still to come: a member's own, or those someone
   * booked for themselves under an organisation's membership.
   */
  async function giveUpPlaces(
    tx: Tx,
    whose: 'member_id' | 'person_id',
    id: string,
    today: string,
  ): Promise<number> {
    const db = membershipDb(tx);
    const booked = await db
      .selectFrom('membership.booking')
      .select(['id', 'event_id'])
      .where(whose, '=', id)
      .where('status', '=', 'booked')
      .execute();
    if (booked.length === 0) return 0;
    const rows = await eventRows(tx)
      .where('id', 'in', [...new Set(booked.map((place) => place.event_id))])
      .execute();
    const over = new Set(
      (await eventReads(deps).withShared(tx, rows))
        .filter((event) => isOver(event, today))
        .map((event) => event.row.id),
    );
    const coming = booked.filter((place) => !over.has(place.event_id)).map((place) => place.id);
    if (coming.length === 0) return 0;
    await db
      .updateTable('membership.booking')
      .set({ status: 'cancelled' })
      .where('id', 'in', coming)
      .execute();
    return coming.length;
  }

  return {
    module: 'membership',
    async erase(tx, subjects) {
      const cleared = Object.fromEntries(COUNTED.map((table) => [table, 0])) as Record<
        Counted,
        number
      >;
      const now = new Date();
      for (const { partyId } of subjects) {
        if (!(await isErased(tx, partyId))) continue;
        const member = await membershipDb(tx)
          .selectFrom('membership.member')
          .select('id')
          .where((eb) =>
            eb.or([eb('person_id', '=', partyId), eb('organisation_id', '=', partyId)]),
          )
          .executeTakeFirst();
        const today = await funderToday(tx, now);
        if (member !== undefined) {
          const counts = await clear(tx, member.id, today);
          for (const table of COUNTED) cleared[table] += counts[table];
        }
        cleared['membership.booking'] += await giveUpPlaces(tx, 'person_id', partyId, today);
      }
      return cleared;
    },
  };
}
