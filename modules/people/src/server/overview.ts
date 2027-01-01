// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The landing page's answer to "what needs doing", and the figures over
// time (ADR 0077). Both count. Neither scores a person, and nothing here
// puts one candidate before another except how long each has waited.
//
// A figure counts applications, so one stays in it after its record is
// deleted: the row that is left holds a stage, days and no one's name.

import { addDays, instantAt, localAt, todayIn } from '@pixel-scientists/domain/platform';

import type { Figures, FiguresQuery, Overview, StageKind } from '../contracts/index.ts';
import { stageKinds } from '../contracts/index.ts';
import { candidateReads } from './candidates.ts';
import {
  helpers,
  isoOrNull,
  peopleDb,
  tenantOf,
  type Args,
  type PeopleDependencies,
} from './context.ts';
import { interviewHandlers } from './interviews.ts';
import { candidateRows, moving } from './moves.ts';
import { isToScore, scoringHandlers } from './scoring.ts';
import { readRules } from './settings.ts';
import { readVacancies, vacancyHandlers } from './vacancies.ts';

/** Rows of each kind on the landing page. */
const SHOWN = 6;
/** How far ahead it looks for records the schedule will delete. */
const CLEARING_DAYS = 30;
const DAY = 86_400_000;

const dayStart = (zone: string, day: string): Date =>
  instantAt(zone, `${day}T00:00`) ??
  instantAt(zone, `${day}T01:00`) ??
  new Date(`${day}T00:00:00Z`);

/** The `YYYY-MM` of each of twelve months, oldest first, ending with `last`. */
function twelveMonths(last: string): string[] {
  const [year = 0, month = 1] = last.split('-').map(Number);
  return Array.from({ length: 12 }, (_, index) =>
    new Date(Date.UTC(year, month - 12 + index, 1)).toISOString().slice(0, 7),
  );
}

const nextMonth = (month: string): string => {
  const [year = 0, number = 1] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 10);
};

/** The middle value, or the lower of the middle two; null for none. */
export function median(values: readonly number[]): number | null {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? null;
}

export function overviewHandlers(deps: PeopleDependencies) {
  const { now } = helpers(deps);
  const { jobsAppliedFor } = moving(deps);
  const { summaries: vacancySummaries } = vacancyHandlers(deps);
  const { summaries: candidateSummaries } = candidateReads(deps);
  const { toList } = interviewHandlers(deps);
  const { listMyScoring } = scoringHandlers(deps);

  const countOf = async (query: {
    executeTakeFirstOrThrow: () => Promise<{ n: string }>;
  }): Promise<number> => Number((await query.executeTakeFirstOrThrow()).n);

  async function getRecruitmentOverview(args: Args<unknown>): Promise<Overview> {
    const { tx, context } = args;
    const db = peopleDb(tx);
    const moment = now();
    // The lists leave these jobs' candidates out, so what counts towards one does too.
    const applied = await jobsAppliedFor(tx, context);
    const { timeZone } = await tenantOf(tx);
    const today = todayIn(timeZone, moment);
    const rules = await readRules(tx);
    const statuses = await db
      .selectFrom('people.vacancy')
      .select((eb) => ['status', eb.fn.countAll<string>().as('n')])
      .groupBy('status')
      .execute();
    const status = (name: string) => Number(statuses.find((row) => row.status === name)?.n ?? 0);
    const open = db
      .selectFrom('people.candidate as c')
      .innerJoin('people.stage as s', 's.id', 'c.stage_id')
      .innerJoin('people.vacancy as v', 'v.id', 'c.vacancy_id')
      .where('c.ended_at', 'is', null)
      .where('c.cleared_at', 'is', null)
      .$if(applied.length > 0, (rows) => rows.where('c.vacancy_id', 'not in', [...applied]));
    const candidates = await open
      .select((eb) => [
        eb.fn.countAll<string>().as('all'),
        eb.fn
          .countAll<string>()
          .filterWhere('s.kind', '=', 'sift')
          .filterWhere('v.sift_finished_at', 'is', null)
          .as('sift'),
        eb.fn.countAll<string>().filterWhere('v.status', 'in', ['closed', 'cancelled']).as('over'),
      ])
      .executeTakeFirstOrThrow();
    const siftToFinish = await countOf(
      db
        .selectFrom('people.vacancy as v')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('v.sift_finished_at', 'is', null)
        .where((eb) =>
          eb.or([
            eb('v.status', '=', 'closed'),
            eb.and([eb('v.status', '=', 'open'), eb('v.closes_at', '<=', moment)]),
          ]),
        )
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('people.candidate as c')
              .select('c.id')
              .whereRef('c.vacancy_id', '=', 'v.id')
              .where('c.ended_at', 'is', null),
          ),
        ),
    );
    const noSlot = await countOf(
      open
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('s.kind', '=', 'interview')
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('people.slot as t')
                .select('t.id')
                .whereRef('t.candidate_id', '=', 'c.id')
                .whereRef('t.stage_id', '=', 'c.stage_id'),
            ),
          ),
        ),
    );
    const slots = await db
      .selectFrom('people.slot')
      .select((eb) => [
        eb.fn
          .countAll<string>()
          .filterWhere('starts_at', '>', moment)
          .filterWhere('starts_at', '<', dayStart(timeZone, addDays(today, 7)))
          .as('week'),
        eb.fn
          .countAll<string>()
          .filterWhere('ends_at', '<=', moment)
          .filterWhere('outcome', 'is', null)
          .as('over'),
      ])
      .where('candidate_id', 'is not', null)
      .executeTakeFirstOrThrow();
    const offersOut = await countOf(
      db
        .selectFrom('people.offer')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('status', '=', 'made'),
    );
    const checksToSee = await countOf(
      db
        .selectFrom('people.offer_check as k')
        .innerJoin('people.candidate as c', 'c.id', 'k.candidate_id')
        .innerJoin('people.offer as o', 'o.candidate_id', 'c.id')
        .select((eb) => eb.fn.count<string>('c.id').distinct().as('n'))
        .where('o.status', '=', 'accepted')
        .where('k.seen_on', 'is', null)
        .where('c.cleared_at', 'is', null),
    );
    const referencesToRead = context.membership.permissions.has('people.candidates.manage')
      ? await countOf(
          db
            .selectFrom('people.reference as r')
            .innerJoin('people.candidate as c', 'c.id', 'r.candidate_id')
            .select((eb) => eb.fn.count<string>('c.id').distinct().as('n'))
            .where('r.status', '=', 'given')
            .where('r.read_at', 'is', null)
            .$if(applied.length > 0, (rows) => rows.where('c.vacancy_id', 'not in', [...applied])),
        )
      : 0;
    const clearing =
      rules === null
        ? 0
        : await countOf(
            db
              .selectFrom('people.candidate as c')
              .innerJoin('people.stage as s', 's.id', 'c.stage_id')
              .select((eb) => eb.fn.countAll<string>().as('n'))
              .where('c.cleared_at', 'is', null)
              .where((eb) =>
                eb(
                  'c.ended_at',
                  '<=',
                  eb.fn<Date>('date_subtract', [
                    eb.cast<Date>(
                      eb.val(new Date(moment.getTime() + CLEARING_DAYS * DAY)),
                      'timestamptz',
                    ),
                    eb.fn<string>('make_interval', [
                      eb.cast<number>(eb.val(0), 'integer'),
                      eb
                        .case()
                        .when('s.kind', '=', 'hired')
                        .then(eb.cast<number>(eb.val(rules.keep_hired_months), 'integer'))
                        .else(eb.cast<number>(eb.val(rules.keep_months), 'integer'))
                        .end(),
                    ]),
                  ]),
                ),
              ),
          );

    const live = await db
      .selectFrom('people.vacancy as v')
      .select('v.id')
      .where((eb) =>
        eb.or([
          eb('v.status', '=', 'open'),
          eb.and([
            eb('v.status', '=', 'closed'),
            eb.exists(
              eb
                .selectFrom('people.candidate as c')
                .select('c.id')
                .whereRef('c.vacancy_id', '=', 'v.id')
                .where('c.ended_at', 'is', null),
            ),
          ]),
        ]),
      )
      .orderBy('v.closes_at', (order) => order.asc().nullsLast())
      .orderBy('v.id')
      .limit(SHOWN)
      .execute();
    const liveRows = await readVacancies(
      tx,
      live.map(({ id }) => id),
    );
    const waiting = await candidateRows(tx)
      .$if(applied.length > 0, (rows) => rows.where('c.vacancy_id', 'not in', [...applied]))
      .where('c.ended_at', 'is', null)
      .where('c.cleared_at', 'is', null)
      .orderBy((eb) =>
        eb.fn.coalesce(
          eb
            .selectFrom('people.stage_move as m')
            .select((inner) => inner.fn.max('m.created_at').as('at'))
            .whereRef('m.candidate_id', '=', 'c.id'),
          'c.applied_at',
        ),
      )
      .orderBy('c.id')
      .limit(SHOWN)
      .execute();
    const interviews = (await toList(tx, context, undefined)).slots.filter(
      (slot) => slot.candidate !== null,
    );
    const mine = context.membership.permissions.has('people.panel.score')
      ? (await listMyScoring(args)).scoring
      : [];
    return {
      setUp: rules !== null,
      timeZone,
      now: {
        openVacancies: status('open'),
        candidates: Number(candidates.all),
        interviewsThisWeek: Number(slots.week),
        offersOut,
      },
      waiting: {
        toApprove: status('asked'),
        toAdvertise: status('approved'),
        toSift: Number(candidates.sift),
        mine: mine.reduce((sum, row) => sum + row.candidates.filter(isToScore).length, 0),
        siftToFinish,
        noSlot,
        attendance: Number(slots.over),
        offersToAnswer: offersOut,
        checksToSee,
        referencesToRead,
        noOutcome: Number(candidates.over),
        clearing,
      },
      vacancies: await vacancySummaries(
        tx,
        live.flatMap(({ id }) => liveRows.get(id) ?? []),
      ),
      candidates: await candidateSummaries(tx, context, waiting),
      interviews: interviews.slice(0, SHOWN),
    };
  }

  /** When each vacancy first opened and first had an offer accepted, for those filled by a day. */
  const daysBetween = (from: Date, to: Date): number =>
    Math.max(0, Math.round((to.getTime() - from.getTime()) / DAY));

  async function getRecruitmentFigures({
    tx,
    input,
  }: Args<{ query: FiguresQuery }>): Promise<Figures> {
    const { vacancy } = input.query;
    const db = peopleDb(tx);
    const moment = now();
    const { timeZone } = await tenantOf(tx);
    const thisMonth = localAt(timeZone, moment).slice(0, 7);
    const lastMonth =
      input.query.to === undefined || input.query.to > thisMonth ? thisMonth : input.query.to;
    const months = twelveMonths(lastMonth);
    const from = `${months[0] ?? lastMonth}-01`;
    const until = nextMonth(lastMonth);
    const span = [dayStart(timeZone, from), dayStart(timeZone, until)] as const;
    const within = (at: Date | null): at is Date => at !== null && at >= span[0] && at < span[1];
    const monthOf = (at: Date): string => localAt(timeZone, at).slice(0, 7);

    const applications = await db
      .selectFrom('people.candidate as c')
      .innerJoin('people.stage as s', 's.id', 'c.stage_id')
      .leftJoin('people.list_item as h', 'h.id', 'c.heard_id')
      .select(['c.id', 'c.vacancy_id', 'c.person_id', 'c.applied_at', 's.kind', 'h.name as heard'])
      .where('c.applied_at', '>=', span[0])
      .where('c.applied_at', '<', span[1])
      .$if(vacancy !== undefined, (query) => query.where('c.vacancy_id', '=', vacancy ?? ''))
      .orderBy('c.applied_at')
      .orderBy('c.number')
      .execute();
    // Somebody who applied for one job more than once is one person, counted from the first time.
    const firsts = new Map<string, (typeof applications)[number]>();
    const firstOf = new Map<string, string>();
    for (const row of applications) {
      const key = `${row.vacancy_id} ${row.person_id ?? row.id}`;
      const first = firsts.get(key) ?? row;
      firsts.set(key, first);
      firstOf.set(row.id, first.id);
    }
    const applied = [...firsts.values()];
    /** Each kind of stage each of them ever got to, where they are now included. */
    const steps = await db
      .selectFrom('people.stage_move as m')
      .innerJoin('people.stage as s', 's.id', 'm.to_stage_id')
      .innerJoin('people.candidate as c', 'c.id', 'm.candidate_id')
      .select(['m.candidate_id', 's.kind'])
      .distinct()
      .where('c.applied_at', '>=', span[0])
      .where('c.applied_at', '<', span[1])
      .$if(vacancy !== undefined, (query) => query.where('c.vacancy_id', '=', vacancy ?? ''))
      .execute();
    const reached = new Map<string, Set<string>>(applied.map((row) => [row.id, new Set()]));
    for (const row of [
      ...applications.map(({ id, kind }) => ({ candidate_id: id, kind })),
      ...steps,
    ]) {
      reached.get(firstOf.get(row.candidate_id) ?? '')?.add(row.kind);
    }
    const got = (kind: StageKind, ids = applied.map((row) => row.id)): number =>
      ids.filter((id) => reached.get(id)?.has(kind) === true).length;

    const answered = await db
      .selectFrom('people.offer as o')
      .innerJoin('people.candidate as c', 'c.id', 'o.candidate_id')
      .select(['c.vacancy_id', 'o.status', 'o.answered_at'])
      .where('o.answered_at', '>=', span[0])
      .where('o.answered_at', '<', span[1])
      .$if(vacancy !== undefined, (query) => query.where('c.vacancy_id', '=', vacancy ?? ''))
      .execute();
    const turnedDown = await db
      .selectFrom('people.stage_move as m')
      .innerJoin('people.stage as s', 's.id', 'm.to_stage_id')
      .innerJoin('people.candidate as c', 'c.id', 'm.candidate_id')
      .leftJoin('people.list_item as r', 'r.id', 'm.reason_id')
      .select(['m.candidate_id', 'm.created_at', 's.kind', 'r.name as reason'])
      .where('s.kind', 'in', ['unsuccessful', 'hired'])
      .where('m.created_at', '>=', span[0])
      .where('m.created_at', '<', span[1])
      .$if(vacancy !== undefined, (query) => query.where('c.vacancy_id', '=', vacancy ?? ''))
      .orderBy('m.created_at')
      .orderBy('m.id')
      .execute();
    // The last move of each kind is the one that stood.
    const ended = new Map(turnedDown.map((row) => [`${row.kind} ${row.candidate_id}`, row]));
    const outcomes = [...ended.values()];
    const reasons = new Map<string, number>();
    for (const { kind, reason } of outcomes) {
      if (kind === 'unsuccessful' && reason !== null) {
        reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      }
    }

    const touched = [...new Set([...applied, ...answered].map((row) => row.vacancy_id))];
    const jobs = await db
      .selectFrom('people.vacancy as v')
      .select((eb) => [
        'v.id',
        'v.title',
        'v.opened_at',
        eb
          .selectFrom('people.offer as o')
          .innerJoin('people.candidate as c', 'c.id', 'o.candidate_id')
          .select((inner) => inner.fn.min('o.answered_at').as('at'))
          .whereRef('c.vacancy_id', '=', 'v.id')
          .where('o.status', '=', 'accepted')
          .as('filled_at'),
      ])
      .where((eb) =>
        vacancy !== undefined
          ? eb('v.id', '=', vacancy)
          : eb.or([
              eb.and([eb('v.opened_at', '>=', span[0]), eb('v.opened_at', '<', span[1])]),
              ...(touched.length === 0 ? [] : [eb('v.id', 'in', touched)]),
            ]),
      )
      .orderBy('v.opened_at', (order) => order.desc().nullsLast())
      .orderBy('v.id')
      .limit(200)
      .execute();
    const toFill = (job: (typeof jobs)[number]): number | null =>
      job.opened_at === null || job.filled_at === null
        ? null
        : daysBetween(job.opened_at, job.filled_at);
    const filled = jobs.filter((job) => within(job.filled_at));

    const sources = Map.groupBy(applied, (row) => row.heard);
    return {
      from,
      to: addDays(until, -1),
      months: months.map((month) => ({
        month,
        applied: applied.filter((row) => monthOf(row.applied_at) === month).length,
        opened: jobs.filter((job) => within(job.opened_at) && monthOf(job.opened_at) === month)
          .length,
        hired: outcomes.filter((row) => row.kind === 'hired' && monthOf(row.created_at) === month)
          .length,
        declined: answered.filter(
          (row) =>
            row.status === 'declined' &&
            row.answered_at !== null &&
            monthOf(row.answered_at) === month,
        ).length,
      })),
      reached: stageKinds.map((kind) => ({ kind, candidates: got(kind) })),
      medianDaysToFill: median(
        filled.flatMap((job) => {
          const days = toFill(job);
          return days === null ? [] : [days];
        }),
      ),
      filled: filled.length,
      offersAnswered: answered.length,
      offersAccepted: answered.filter((row) => row.status === 'accepted').length,
      heard: [...sources]
        .map(([source, rows]) => ({
          source,
          applied: rows.length,
          hired: got(
            'hired',
            rows.map((row) => row.id),
          ),
        }))
        .toSorted((a, b) => b.applied - a.applied),
      reasons: [...reasons]
        .map(([reason, count]) => ({ reason, candidates: count }))
        .toSorted((a, b) => b.candidates - a.candidates),
      vacancies: jobs.map((job) => {
        const ids = applied.filter((row) => row.vacancy_id === job.id).map((row) => row.id);
        return {
          id: job.id,
          title: job.title,
          openedAt: isoOrNull(job.opened_at),
          applied: ids.length,
          interviewed: got('interview', ids),
          hired: got('hired', ids),
          daysToFill: toFill(job),
        };
      }),
    };
  }

  return { getRecruitmentOverview, getRecruitmentFigures };
}
