// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The first page: what needs doing across bids, reports, funds and kept
// answers, and how bids stand. Nothing here decides anything; a date that
// has passed stays on the list until somebody deals with it.

import {
  MAX_TODO,
  todoKinds,
  type FinderTodo,
  type Overview,
  type StageKind,
  type TodoItem,
  type TodoKind,
} from '../contracts/index.ts';
import {
  addDays,
  finderDb,
  moneyIn,
  type Args,
  type FinderContext,
  type FinderDependencies,
  type Tx,
} from './context.ts';
import { sentBids, tally } from './figures.ts';
import { isSetUp, readSettings, readStages } from './setup.ts';
import { yearName, yearOf } from './years.ts';

type Member = FinderContext['membership'];

async function toSignOff(tx: Tx, member: Member): Promise<TodoItem[]> {
  if (
    !member.permissions.has('finder.bids.sign_off') ||
    !member.permissions.has('platform.approvals.decide')
  ) {
    return [];
  }
  const rows = await finderDb(tx)
    .selectFrom('finder.bid_approval as l')
    .innerJoin('app.approval_request as q', 'q.id', 'l.approval_request_id')
    .innerJoin('finder.bid as b', 'b.id', 'l.bid_id')
    .innerJoin('finder.funder as r', 'r.id', 'b.funder_id')
    .select((eb) => [
      'b.id',
      'b.title as name',
      'r.name as funder',
      eb.cast<string | null>('b.deadline_on', 'text').as('on'),
    ])
    .where('q.status', '=', 'pending')
    .where('q.requested_by', '<>', member.id)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('app.approval_decision as d')
            .select('d.request_id')
            .whereRef('d.request_id', '=', 'q.id')
            .where('d.decided_by', '=', member.id),
        ),
      ),
    )
    .execute();
  return rows.map((row) => ({ kind: 'sign_off' as const, ...row }));
}

/** Bids being written with a date to meet, and bids nobody has heard back about. */
async function datedBids(tx: Tx, today: string, soon: string): Promise<TodoItem[]> {
  const rows = await finderDb(tx)
    .selectFrom('finder.bid as b')
    .innerJoin('finder.funder as r', 'r.id', 'b.funder_id')
    .select((eb) => [
      'b.id',
      'b.title as name',
      'r.name as funder',
      'b.state',
      eb.cast<string | null>('b.deadline_on', 'text').as('deadline_on'),
      eb.cast<string | null>('b.expected_on', 'text').as('expected_on'),
    ])
    .where((eb) => {
      const day = (value: string) => eb.cast<Date>(eb.val(value), 'date');
      return eb.or([
        eb.and([eb('b.state', '=', 'preparing'), eb('b.deadline_on', '<=', day(soon))]),
        eb.and([eb('b.state', '=', 'sent'), eb('b.expected_on', '<', day(today))]),
      ]);
    })
    .execute();
  return rows.map(({ id, name, funder, state, deadline_on: due, expected_on: expected }) => {
    const about = { id, name, funder };
    if (state === 'sent') return { kind: 'answer_overdue', ...about, on: expected };
    return { kind: due !== null && due < today ? 'bid_late' : 'bid_due', ...about, on: due };
  });
}

async function reportsDue(tx: Tx, today: string, soon: string): Promise<TodoItem[]> {
  const rows = await finderDb(tx)
    .selectFrom('finder.bid_report as p')
    .innerJoin('finder.bid as b', 'b.id', 'p.bid_id')
    .innerJoin('finder.funder as r', 'r.id', 'b.funder_id')
    .select((eb) => [
      'b.id',
      'p.name',
      'r.name as funder',
      eb.cast<string>('p.due_on', 'text').as('on'),
    ])
    .where('b.state', '=', 'won')
    .where('p.sent_on', 'is', null)
    .where((eb) => eb('p.due_on', '<=', eb.cast<Date>(eb.val(soon), 'date')))
    .execute();
  return rows.map((row) => ({ kind: row.on < today ? 'report_late' : 'report_due', ...row }));
}

/** Funds somebody decided to bid to that close soon, with no bid started since or still open. */
async function fundsClosing(tx: Tx, today: string, soon: string): Promise<TodoItem[]> {
  const rows = await finderDb(tx)
    .selectFrom('finder.fund as f')
    .innerJoin('finder.funder as r', 'r.id', 'f.funder_id')
    .innerJoinLateral(
      (eb) =>
        eb
          .selectFrom('finder.fit_check as c')
          .select(['c.decision', 'c.created_at'])
          .whereRef('c.fund_id', '=', 'f.id')
          .orderBy('c.created_at', 'desc')
          .orderBy('c.id', 'desc')
          .limit(1)
          .as('fit'),
      (join) => join.onTrue(),
    )
    .select((eb) => [
      'f.id',
      'f.name',
      'r.name as funder',
      eb.cast<string | null>('f.closes_on', 'text').as('on'),
    ])
    .where('f.archived_at', 'is', null)
    .where('r.archived_at', 'is', null)
    .where('fit.decision', '=', 'bid')
    .where((eb) => {
      const day = (value: string) => eb.cast<Date>(eb.val(value), 'date');
      return eb.and([
        eb('f.closes_on', '>=', day(today)),
        eb('f.closes_on', '<=', day(soon)),
        eb.not(
          eb.exists(
            eb
              .selectFrom('finder.bid as b')
              .select('b.id')
              .whereRef('b.fund_id', '=', 'f.id')
              .where((inner) =>
                inner.or([
                  inner('b.state', 'in', ['preparing', 'sent']),
                  inner('b.created_at', '>=', inner.ref('fit.created_at')),
                ]),
              ),
          ),
        ),
      ]);
    })
    .execute();
  return rows.map((row) => ({ kind: 'fund_closing', ...row }));
}

async function answersToReview(tx: Tx, today: string): Promise<TodoItem[]> {
  const rows = await finderDb(tx)
    .selectFrom('finder.answer')
    .select((eb) => ['id', 'title', eb.cast<string | null>('review_on', 'text').as('on')])
    .where('archived_at', 'is', null)
    .where((eb) => eb('review_on', '<=', eb.cast<Date>(eb.val(today), 'date')))
    .execute();
  return rows.map(({ id, title, on }) => ({
    kind: 'answer_review',
    id,
    name: title,
    funder: null,
    on,
  }));
}

async function readTodo(tx: Tx, today: string, member: Member): Promise<FinderTodo> {
  const { closingDays, reportDays } = await readSettings(tx);
  const soon = addDays(today, closingDays);
  const signing = await toSignOff(tx, member);
  // A bid waiting for the reader cannot be finished until they have signed it off, so it shows once.
  const waits = new Set(signing.map(({ id }) => id));
  const dated = (await datedBids(tx, today, soon)).filter(
    ({ kind, id }) => kind !== 'bid_due' || !waits.has(id),
  );
  const items = [
    ...signing,
    ...dated,
    ...(await reportsDue(tx, today, addDays(today, reportDays))),
    ...(await fundsClosing(tx, today, soon)),
    ...(await answersToReview(tx, today)),
  ].sort(
    (a, b) =>
      todoKinds.indexOf(a.kind) - todoKinds.indexOf(b.kind) ||
      (a.on ?? '9999').localeCompare(b.on ?? '9999') ||
      a.name.localeCompare(b.name),
  );
  return {
    items: items.slice(0, MAX_TODO),
    counts: Object.fromEntries(
      todoKinds.map((kind) => [kind, items.filter((item) => item.kind === kind).length]),
    ) as Record<TodoKind, number>,
  };
}

const OPEN: readonly StageKind[] = ['preparing', 'sent'];

export function overviewHandlers(deps: FinderDependencies) {
  return {
    getFinderTodo: async ({ tx, context }: Pick<Args<unknown>, 'tx' | 'context'>) =>
      readTodo(tx, await deps.today(tx), context.membership),

    getOverview: async ({
      tx,
      context,
    }: Pick<Args<unknown>, 'tx' | 'context'>): Promise<Overview> => {
      const today = await deps.today(tx);
      const { yearStart } = await deps.books(tx);
      const { currency, minor, missingRates } = await moneyIn(deps, tx);
      const asked = new Map<string, number>();
      for (const row of await finderDb(tx)
        .selectFrom('finder.bid')
        .select((eb) => ['stage_id', 'currency', eb.fn.sum<string>('asked_minor').as('asked')])
        .where('state', 'in', [...OPEN])
        .groupBy(['stage_id', 'currency'])
        .execute()) {
        asked.set(row.stage_id, (asked.get(row.stage_id) ?? 0) + minor(row.asked, row.currency));
      }
      const allStages = await readStages(tx);
      const stages = allStages
        .filter(({ kind, archived, bids }) => OPEN.includes(kind) && (!archived || bids > 0))
        .map(({ id, name, kind, bids }) => ({
          stage: { id, name, kind },
          bids,
          askedMinor: asked.get(id) ?? 0,
        }));
      const sent = await sentBids(tx, minor);
      const thisYear = yearOf(today, yearStart);
      const yearly = (year: number) => ({
        name: yearName(year, yearStart),
        ...tally(sent, (day) => yearOf(day, yearStart) === year),
      });
      const waiting = stages.filter(({ stage }) => stage.kind === 'sent');
      return {
        setUp: isSetUp(allStages),
        currency,
        todo: await readTodo(tx, today, context.membership),
        stages,
        thisYear: yearly(thisYear),
        lastYear: yearly(thisYear - 1),
        waiting: waiting.reduce((sum, { bids }) => sum + bids, 0),
        waitingMinor: waiting.reduce((sum, { askedMinor }) => sum + askedMinor, 0),
        missingRates: missingRates(),
      };
    },
  };
}
