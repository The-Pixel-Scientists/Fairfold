// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whose membership the caller may reach on the portal (rule 6): their own,
// and an organisation's while they are named as looking after it and the
// shared record still says they are its contact. Every portal read and
// change starts here, and anything else reads as missing.

import {
  membershipDb,
  type MembershipContext,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import { memberRows, type MemberRow } from './rows.ts';

export interface Reach {
  /** The caller's person, or null before they have one. */
  readonly personId: string | null;
  /** Their own first, then each organisation's. */
  readonly rows: readonly MemberRow[];
}

/**
 * Which of these memberships are the caller's own, or an organisation's they
 * look after. Nobody decides those, or records money towards them.
 */
export const aboutCaller =
  (deps: Pick<MembershipDependencies, 'personFor'>) =>
  async (
    tx: Tx,
    context: Pick<MembershipContext, 'session'>,
    members: readonly Pick<MemberRow, 'id' | 'person_id'>[],
  ): Promise<ReadonlySet<string>> => {
    const self = await deps.personFor(tx, context.session.userId);
    if (self === null || members.length === 0) return new Set();
    const looksAfter = await membershipDb(tx)
      .selectFrom('membership.contact')
      .select('member_id')
      .where('person_id', '=', self)
      .where(
        'member_id',
        'in',
        members.map(({ id }) => id),
      )
      .execute();
    return new Set([
      ...members.filter(({ person_id }) => person_id === self).map(({ id }) => id),
      ...looksAfter.map(({ member_id }) => member_id),
    ]);
  };

export function ownMemberships(deps: MembershipDependencies) {
  async function reach(tx: Tx, context: Pick<MembershipContext, 'session'>): Promise<Reach> {
    const personId = await deps.personFor(tx, context.session.userId);
    if (personId === null) return { personId, rows: [] };
    const looksAfter = await membershipDb(tx)
      .selectFrom('membership.contact')
      .select('member_id')
      .where('person_id', '=', personId)
      .execute();
    const rows = await memberRows(tx)
      .where((eb) =>
        eb.or([
          eb('m.person_id', '=', personId),
          ...(looksAfter.length === 0
            ? []
            : [
                eb(
                  'm.id',
                  'in',
                  looksAfter.map((row) => row.member_id),
                ),
              ]),
        ]),
      )
      .orderBy('m.created_at')
      .orderBy('m.id')
      .execute();
    const mine: MemberRow[] = [];
    for (const row of rows) {
      if (row.organisation_id === null) mine.unshift(row);
      else if (await deps.isContact(tx, personId, row.organisation_id)) mine.push(row);
    }
    return { personId, rows: mine };
  }

  /** One membership the caller may reach, or the answer a missing record gets. */
  async function one(tx: Tx, context: MembershipContext, memberId: string): Promise<MemberRow> {
    const row = (await reach(tx, context)).rows.find(({ id }) => id === memberId);
    if (row === undefined) throw deps.notFound();
    return row;
  }

  /** The caller's own personal membership, or null for someone who has none. */
  async function personal(
    tx: Tx,
    context: Pick<MembershipContext, 'session'>,
  ): Promise<MemberRow | null> {
    return (await reach(tx, context)).rows.find((row) => row.person_id !== null) ?? null;
  }

  return { reach, one, personal };
}
