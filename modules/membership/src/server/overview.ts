// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The landing page: how many belong, what is owed, and the work waiting for
// someone. Everything is counted from the rows themselves when it is asked
// for, so a correction shows at once.

import type { Overview, Standing } from '../contracts/index.ts';
import { applicationReads, OPEN } from './application-rows.ts';
import {
  currencyOf,
  helpers,
  membershipDb,
  type Args,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import { eventReads, isOver } from './event-reads.ts';
import { atStanding, dueToRenew, memberReads, memberRows } from './rows.ts';
import { readRules } from './settings.ts';

/** Rows of each kind on the landing page. */
const SHOWN = 6;

export function overviewHandlers(deps: MembershipDependencies) {
  const { today: todayFor } = helpers(deps);
  const reads = memberReads(deps);
  const events = eventReads(deps);
  const { applicationRows, summaries } = applicationReads(deps);

  /** What is open now, and how much of it is past its day. */
  async function owing(tx: Tx, today: string) {
    const row = await membershipDb(tx)
      .selectFrom('membership.charge as c')
      .leftJoinLateral(
        (eb) =>
          eb
            .selectFrom('membership.payment as p')
            .select((paid) =>
              paid.fn.coalesce(paid.fn.sum<string>('p.amount_minor'), paid.val('0')).as('paid'),
            )
            .whereRef('p.charge_id', '=', 'c.id')
            .as('got'),
        (join) => join.onTrue(),
      )
      .select((eb) => [
        eb.fn
          .sum<string | null>(
            eb.fn<string>('greatest', [eb('c.amount_minor', '-', eb.ref('got.paid')), eb.val(0)]),
          )
          .as('owed'),
        eb.fn.countAll<string>().filterWhere('c.due_on', '<', today).as('overdue'),
      ])
      .where('c.status', '=', 'open')
      .executeTakeFirstOrThrow();
    return { owed: Number(row.owed ?? 0), overdue: Number(row.overdue) };
  }

  async function getMembershipOverview({ tx }: Args<unknown>): Promise<Overview> {
    const db = membershipDb(tx);
    const rules = await readRules(tx);
    const today = await todayFor(tx);
    const graceDays = rules?.grace_days ?? 0;
    const members = await db
      .selectFrom('membership.member')
      .select((eb) => [
        eb.fn.count<string>('person_id').as('people'),
        eb.fn.count<string>('organisation_id').as('organisations'),
      ])
      .where('status', '=', 'member')
      .executeTakeFirstOrThrow();
    const standing = async (at: Standing): Promise<number> =>
      Number(
        (
          await atStanding(memberRows(tx), at, today, graceDays)
            .clearSelect()
            .select((eb) => eb.fn.countAll<string>().as('n'))
            .executeTakeFirstOrThrow()
        ).n,
      );
    const { renewals } = await dueToRenew(memberRows(tx), today, rules?.renew_days ?? 0)
      .clearSelect()
      .select((eb) => eb.fn.countAll<string>().as('renewals'))
      .executeTakeFirstOrThrow();
    const { paid } = await db
      .selectFrom('membership.payment')
      .select((eb) => eb.fn.sum<string | null>('amount_minor').as('paid'))
      .where('paid_on', '>=', `${today.slice(0, 7)}-01`)
      .executeTakeFirstOrThrow();
    const waiting = await db
      .selectFrom('membership.application')
      .select((eb) => ['status', eb.fn.countAll<string>().as('n')])
      .where('status', 'in', [...OPEN])
      .groupBy('status')
      .execute();
    const { reviews } = await db
      .selectFrom('membership.review_member as rm')
      .innerJoin('membership.review as r', 'r.id', 'rm.review_id')
      .select((eb) => eb.fn.countAll<string>().as('reviews'))
      .where('rm.status', '=', 'sent')
      .where('r.closed_at', 'is', null)
      .executeTakeFirstOrThrow();
    const money = await owing(tx, today);
    const { ahead } = await db
      .selectFrom('membership.charge as c')
      .innerJoin('membership.member as m', 'm.id', 'c.member_id')
      .select((eb) => eb.fn.countAll<string>().as('ahead'))
      .where('m.status', 'in', ['left', 'lapsed'])
      .where('c.kind', '=', 'subscription')
      .whereRef('c.covers_from', '>', 'm.ended_on')
      .where(
        (eb) =>
          eb
            .selectFrom('membership.payment as p')
            .select((paid) => paid.fn.sum<string>('p.amount_minor').as('paid'))
            .whereRef('p.charge_id', '=', 'c.id'),
        '>',
        '0',
      )
      .executeTakeFirstOrThrow();
    const every = await events.every(tx);
    const coming = every.filter((event) => !isOver(event, today) && !event.shared.cancelled);
    const past = await events.summaries(
      tx,
      every.filter((event) => isOver(event, today) && !event.shared.cancelled),
      today,
    );
    const applying = (status: string) =>
      Number(waiting.find((row) => row.status === status)?.n ?? 0);
    return {
      setUp: rules !== null,
      currency: rules?.currency ?? (await currencyOf(tx)),
      now: {
        members: Number(members.people) + Number(members.organisations),
        organisations: Number(members.organisations),
        owedMinor: money.owed,
        paidMinor: Number(paid ?? 0),
        comingEvents: coming.length,
      },
      waiting: {
        applications: applying('waiting'),
        toApprove: applying('asked'),
        unpaid: await standing('unpaid'),
        renewals: Number(renewals),
        late: await standing('late'),
        over: await standing('over'),
        overdue: money.overdue,
        paidAhead: Number(ahead),
        attendance: past.filter((event) => event.toRecord > 0).length,
        reviews: Number(reviews),
        noContact: (await reads.withoutContact(tx)).length,
      },
      applications: await summaries(
        tx,
        await applicationRows(tx)
          .where('a.status', 'in', [...OPEN])
          .orderBy('a.created_at')
          .orderBy('a.id')
          .limit(SHOWN)
          .execute(),
      ),
      over: await reads.summaries(
        tx,
        await atStanding(memberRows(tx), 'over', today, graceDays)
          .orderBy('last.ends_on')
          .orderBy('m.id')
          .limit(SHOWN)
          .execute(),
        { today, graceDays },
      ),
      events: await events.summaries(tx, coming.slice(0, SHOWN), today),
    };
  }

  return { getMembershipOverview };
}
