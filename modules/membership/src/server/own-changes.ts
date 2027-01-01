// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When each thing a member keeps on the portal last changed, for a save made
// from an older copy of it (ADR 0089). Only the caller's own is answered for:
// anything else reads as missing, as it does to the save itself.

import {
  membershipDb,
  type MembershipContext,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import { ownMemberships } from './own.ts';
import { memberReads, type MemberRow } from './rows.ts';
import { readRules } from './settings.ts';
import { developmentYear, developmentYearFrom } from './terms.ts';

type Session = Pick<MembershipContext['session'], 'userId' | 'email'>;

export function ownChanges(deps: MembershipDependencies, todayFor: (tx: Tx) => Promise<string>) {
  const { reach } = ownMemberships(deps);
  const reads = memberReads(deps);

  /** The caller's own record, held as a change to it holds it, or null. */
  async function held(tx: Tx, session: Session): Promise<MemberRow | null> {
    const { rows } = await reach(tx, { session });
    const own = rows.find((row) => row.person_id !== null);
    return own === undefined ? null : reads.hold(tx, own.id);
  }

  async function directoryEntry(tx: Tx, session: Session, memberId: string): Promise<Date | null> {
    const { rows } = await reach(tx, { session });
    if (!rows.some(({ id }) => id === memberId)) return null;
    const row = await membershipDb(tx)
      .selectFrom('membership.directory_entry')
      .select('updated_at')
      .where('member_id', '=', memberId)
      .forUpdate()
      .executeTakeFirst();
    return row?.updated_at ?? null;
  }

  /** Their plan for a year, the one running now when none is named. */
  async function plan(tx: Tx, session: Session, year: number | undefined): Promise<Date | null> {
    const own = await held(tx, session);
    const rules = await readRules(tx);
    if (own === null || rules === null) return null;
    const { startsOn } =
      year === undefined
        ? developmentYear(await todayFor(tx), rules.development_month)
        : developmentYearFrom(year, rules.development_month);
    const row = await membershipDb(tx)
      .selectFrom('membership.plan')
      .select('updated_at')
      .where('member_id', '=', own.id)
      .where('starts_on', '=', startsOn)
      .executeTakeFirst();
    return row?.updated_at ?? null;
  }

  const partOfOwn =
    (table: 'membership.goal' | 'membership.activity') =>
    async (tx: Tx, session: Session, id: string): Promise<Date | null> => {
      const own = await held(tx, session);
      if (own === null) return null;
      const row = await membershipDb(tx)
        .selectFrom(table)
        .select('updated_at')
        .where('id', '=', id)
        .where('member_id', '=', own.id)
        .executeTakeFirst();
      return row?.updated_at ?? null;
    };

  return {
    directoryEntry,
    plan,
    goal: partOfOwn('membership.goal'),
    activity: partOfOwn('membership.activity'),
  };
}
