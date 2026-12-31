// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a member has paid ahead and booked, for whoever is about to end the
// membership. Neither is changed by leaving: the money waits for staff to
// refund or keep, and a place stays until somebody gives it up.

import type { Leaving } from '../contracts/index.ts';
import { membershipDb, type MembershipDependencies, type Tx } from './context.ts';
import { eventReads } from './event-reads.ts';

export function leavingReads(deps: MembershipDependencies) {
  const events = eventReads(deps);

  return async (tx: Tx, memberId: string, today: string): Promise<Leaving> => {
    const paid = await membershipDb(tx)
      .selectFrom('membership.charge as c')
      .innerJoin('membership.payment as p', 'p.charge_id', 'c.id')
      .select((eb) => [
        'c.words',
        eb.cast<string>('c.covers_from', 'text').as('covers_from'),
        eb.fn.sum<string>('p.amount_minor').as('paid'),
      ])
      .where('c.member_id', '=', memberId)
      .where('c.kind', '=', 'subscription')
      .where('c.covers_from', 'is not', null)
      // Staff may say that somebody left some time ago, before a term that has begun since.
      .where((eb) => eb.or([eb('c.covers_to', 'is', null), eb('c.covers_to', '>=', today)]))
      .groupBy(['c.id', 'c.words', 'c.covers_from'])
      .having((eb) => eb.fn.sum('p.amount_minor'), '>', 0)
      .orderBy('c.covers_from')
      .execute();
    const places = await events.placesOf(tx, deps.people, memberId, 50);
    return {
      paid: paid.map((row) => ({
        words: row.words,
        coversFrom: row.covers_from,
        paidMinor: Number(row.paid),
      })),
      places: places
        .filter((place) => !place.cancelled && place.startsOn >= today)
        .map(({ title, startsOn, person }) => ({ title, startsOn, person }))
        .reverse(),
    };
  };
}
