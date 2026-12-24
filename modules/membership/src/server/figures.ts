// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Membership over twelve months: who belonged, who joined and went, how many
// renewed, and the money asked for and paid. Someone counts as a member on a
// day when a term of theirs covers it, so a late entry puts the past right.

import { addDays, addMonths, localAt } from '@pixel-scientists/domain/platform';

import type { Figures, FiguresQuery } from '../contracts/index.ts';
import {
  currencyOf,
  helpers,
  membershipDb,
  type Args,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import { doneIn } from './development-reads.ts';
import { eventReads } from './event-reads.ts';
import { gradesById, readRules } from './settings.ts';
import { developmentYear } from './terms.ts';

interface TermFacts {
  readonly id: string;
  readonly member_id: string;
  readonly grade_id: string;
  readonly from: string;
  readonly until: string | null;
  /** The day their membership ended, if it has. */
  readonly ended_on: string | null;
}

/** Whether a term makes someone a member at the end of a day. Whoever left that day has gone. */
export const covers = (term: TermFacts, day: string): boolean =>
  term.from <= day &&
  (term.until === null || term.until >= day) &&
  (term.ended_on === null || term.ended_on > day || term.from > term.ended_on);

/**
 * Terms that came to their own end in a span of days, and those followed by
 * another. A change of grade splits a term in two: the first part runs
 * straight into a second in another grade, and is not an ending. Every
 * grade's terms are needed to tell, also where one grade is counted.
 */
export function endedIn(
  terms: readonly TermFacts[],
  from: string,
  to: string,
  grade?: string,
): { ended: number; renewed: number } {
  const byMember = new Map<string, TermFacts[]>();
  for (const term of terms) {
    byMember.set(term.member_id, [...(byMember.get(term.member_id) ?? []), term]);
  }
  let ended = 0;
  let renewed = 0;
  for (const term of terms) {
    if (term.until === null || term.until < from || term.until > to) continue;
    if (grade !== undefined && term.grade_id !== grade) continue;
    const { until } = term;
    const next = (byMember.get(term.member_id) ?? [])
      .filter((other) => other.from > until)
      .sort((a, b) => a.from.localeCompare(b.from))[0];
    if (next?.from === addDays(until, 1) && next.grade_id !== term.grade_id) continue;
    ended += 1;
    if (next !== undefined) renewed += 1;
  }
  return { ended, renewed };
}

const lastDayOf = (month: string): string => addDays(addMonths(`${month}-01`, 1), -1);

export function figuresHandlers(deps: MembershipDependencies) {
  const { today: todayFor } = helpers(deps);
  const events = eventReads(deps);

  async function getMembershipFigures({
    tx,
    input,
  }: Args<{ query: FiguresQuery }>): Promise<Figures> {
    const { grade } = input.query;
    const db = membershipDb(tx);
    const today = await todayFor(tx);
    const thisMonth = today.slice(0, 7);
    const lastMonth =
      input.query.to === undefined || input.query.to > thisMonth ? thisMonth : input.query.to;
    const months = Array.from({ length: 12 }, (_, at) =>
      addMonths(`${lastMonth}-01`, at - 11).slice(0, 7),
    );
    const from = `${months[0] ?? lastMonth}-01`;
    const to = lastMonth === thisMonth ? today : lastDayOf(lastMonth);
    const yearAgo = addDays(addMonths(addDays(to, 1), -12), -1);
    const { timezone } = await db
      .selectFrom('app.tenant')
      .select('timezone')
      .executeTakeFirstOrThrow();
    const monthOf = (at: Date) => localAt(timezone, at).slice(0, 7);

    const allTerms: TermFacts[] = await db
      .selectFrom('membership.term as t')
      .innerJoin('membership.member as m', 'm.id', 't.member_id')
      .select((eb) => [
        't.id',
        't.member_id',
        't.grade_id',
        eb.cast<string>('t.starts_on', 'text').as('from'),
        eb.cast<string | null>('t.ends_on', 'text').as('until'),
        eb.cast<string | null>('m.ended_on', 'text').as('ended_on'),
      ])
      .where((eb) => eb.or([eb('t.ends_on', 'is', null), eb('t.ends_on', '>=', yearAgo)]))
      // Terms a merge left with the record it merged away are the other record's days again.
      .where('m.joined_on', 'is not', null)
      .execute();
    const terms = allTerms.filter((term) => grade === undefined || term.grade_id === grade);
    const membersOn = (day: string, inGrade?: string) =>
      new Set(
        terms
          .filter((term) => (inGrade ?? term.grade_id) === term.grade_id && covers(term, day))
          .map((term) => term.member_id),
      ).size;

    let people = db
      .selectFrom('membership.member as m')
      .leftJoin('membership.list_item as r', 'r.id', 'm.leaving_reason_id')
      .select((eb) => [
        'm.status',
        'r.name as reason',
        eb.cast<string | null>('m.joined_on', 'text').as('joined_on'),
        eb.cast<string | null>('m.ended_on', 'text').as('ended_on'),
      ])
      .where((eb) => eb.or([eb('m.joined_on', '>=', from), eb('m.ended_on', '>=', from)]));
    let back = db
      .selectFrom('membership.application as a')
      .innerJoin('membership.member as m', 'm.id', 'a.member_id')
      .select((eb) => [
        'a.decided_at',
        eb.cast<string | null>('m.joined_on', 'text').as('joined_on'),
      ])
      .where('a.kind', '=', 'join')
      .where('a.status', '=', 'accepted')
      .where('a.decided_at', '>=', new Date(`${addDays(from, -1)}T00:00:00Z`));
    let asked = db
      .selectFrom('membership.charge as c')
      .select(['c.amount_minor', 'c.status', 'c.created_at'])
      .where('c.status', '<>', 'cancelled')
      .where('c.created_at', '>=', new Date(`${addDays(from, -1)}T00:00:00Z`));
    let paid = db
      .selectFrom('membership.payment as p')
      .innerJoin('membership.charge as c', 'c.id', 'p.charge_id')
      .innerJoin('membership.member as m', 'm.id', 'c.member_id')
      .select((eb) => [
        eb.fn<string>('to_char', ['p.paid_on', eb.val('YYYY-MM')]).as('month'),
        eb.fn.sum<string>('p.amount_minor').as('paid'),
      ])
      .where('p.paid_on', '>=', from)
      .where('p.paid_on', '<=', to)
      .groupBy('month');
    if (grade !== undefined) {
      people = people.where('m.grade_id', '=', grade);
      back = back.where('m.grade_id', '=', grade);
      asked = asked.where('c.member_id', 'in', (eb) =>
        eb.selectFrom('membership.member as m').select('m.id').where('m.grade_id', '=', grade),
      );
      paid = paid.where('m.grade_id', '=', grade);
    }
    const memberFacts = await people.execute();
    const rejoined = (await back.execute()).flatMap((row) => {
      if (row.decided_at === null) return [];
      const day = localAt(timezone, row.decided_at).slice(0, 10);
      // The application that first made them a member is counted by the day they joined.
      return day === row.joined_on || day < from || day > to ? [] : [day.slice(0, 7)];
    });
    const askedRows = await asked.execute();
    const paidRows = await paid.execute();
    const within = (day: string | null): day is string => day !== null && day >= from && day <= to;
    const gone = memberFacts.filter((row) => row.joined_on !== null && within(row.ended_on));

    const reasons = new Map<string, number>();
    for (const row of gone) {
      if (row.status !== 'left') continue;
      const reason = row.reason ?? '';
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    }

    const grades = [...(await gradesById(tx)).values()];
    const rules = await readRules(tx);
    const held = (await events.every(tx)).filter(
      (event) =>
        !event.shared.cancelled &&
        event.shared.startsOn >= from &&
        event.shared.startsOn <= (to < today ? to : addDays(today, -1)),
    );
    const heldSummaries = await events.summaries(tx, held, today);
    return {
      currency: rules?.currency ?? (await currencyOf(tx)),
      from,
      to,
      months: months.map((month) => {
        const onDay = month === thisMonth ? today : lastDayOf(month);
        return {
          month,
          members: membersOn(onDay),
          joined:
            memberFacts.filter((row) => within(row.joined_on) && row.joined_on.startsWith(month))
              .length + rejoined.filter((at) => at === month).length,
          lapsed: gone.filter((row) => row.status === 'lapsed' && row.ended_on?.startsWith(month))
            .length,
          left: gone.filter((row) => row.status === 'left' && row.ended_on?.startsWith(month))
            .length,
          askedMinor: askedRows
            .filter((row) => monthOf(row.created_at) === month)
            .reduce((sum, row) => sum + Number(row.amount_minor), 0),
          paidMinor: Number(paidRows.find((row) => row.month === month)?.paid ?? 0),
        };
      }),
      grades: grades
        .filter((row) => grade === undefined || row.id === grade)
        .map((row) => ({
          grade: row.name,
          now: membersOn(to, row.id),
          yearAgo: membersOn(yearAgo, row.id),
        }))
        .filter((row) => row.now > 0 || row.yearAgo > 0),
      ...endedIn(allTerms, from, to < today ? to : addDays(today, -1), grade),
      reasons: [...reasons]
        .map(([reason, members]) => ({ reason, members }))
        .sort((a, b) => b.members - a.members || a.reason.localeCompare(b.reason)),
      ...(await unpaid(tx, from, to, grade)),
      events: {
        held: held.length,
        places: heldSummaries.reduce((sum, event) => sum + event.booked, 0),
        came: heldSummaries.reduce((sum, event) => sum + event.came, 0),
      },
      development: await development(tx, grade),
    };
  }

  /** What is owed now, and what was written off in the year. */
  async function unpaid(tx: Tx, from: string, to: string, grade: string | undefined) {
    const row = await membershipDb(tx)
      .selectFrom('membership.charge as c')
      .innerJoin('membership.member as m', 'm.id', 'c.member_id')
      .leftJoinLateral(
        (eb) =>
          eb
            .selectFrom('membership.payment as p')
            .select((own) =>
              own.fn.coalesce(own.fn.sum<string>('p.amount_minor'), own.val('0')).as('paid'),
            )
            .whereRef('p.charge_id', '=', 'c.id')
            .as('got'),
        (join) => join.onTrue(),
      )
      .select((eb) => {
        const left = eb.fn.sum<string | null>(
          eb.fn<string>('greatest', [eb('c.amount_minor', '-', eb.ref('got.paid')), eb.val(0)]),
        );
        return [
          left.filterWhere('c.status', '=', 'open').as('owed'),
          left
            .filterWhere('c.status', '=', 'written_off')
            .filterWhere('c.settled_on', '>=', from)
            .filterWhere('c.settled_on', '<=', to)
            .as('off'),
        ];
      })
      .$if(grade !== undefined, (query) => query.where('m.grade_id', '=', grade ?? ''))
      .executeTakeFirstOrThrow();
    return { owedMinor: Number(row.owed ?? 0), writtenOffMinor: Number(row.off ?? 0) };
  }

  /** Members with a development target this year, and how many have reached it. */
  async function development(tx: Tx, grade: string | undefined) {
    const rules = await readRules(tx);
    if (rules?.development !== true) return { withTarget: 0, met: 0 };
    const targets = new Map(
      [...(await gradesById(tx)).values()].flatMap((row) =>
        row.developmentTarget === null || (grade !== undefined && row.id !== grade)
          ? []
          : [[row.id, row.developmentTarget] as const],
      ),
    );
    if (targets.size === 0) return { withTarget: 0, met: 0 };
    const members = await membershipDb(tx)
      .selectFrom('membership.member')
      .select(['id', 'grade_id'])
      .where('status', '=', 'member')
      .where('person_id', 'is not', null)
      .where('grade_id', 'in', [...targets.keys()])
      .execute();
    const year = developmentYear(await todayFor(tx), rules.development_month);
    const done = await doneIn(
      tx,
      members.map((row) => row.id),
      year,
    );
    return {
      withTarget: members.length,
      met: members.filter((row) => (done.get(row.id) ?? 0) >= (targets.get(row.grade_id) ?? 0))
        .length,
    };
  }

  return { getMembershipFigures };
}
