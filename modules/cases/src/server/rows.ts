// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A case as a row: what a list, the first page and the top of its own page
// all show. Every query starts from `cases.case` through the reach filter of
// ADR 0037, so a case the member cannot open is neither shown nor counted,
// and emergency access to one never puts it on a list. The database's own
// policies hold the same line underneath.

import type { ExpressionBuilder } from '@pixel-scientists/db';

import {
  flagLevels,
  type CaseAttention,
  type CaseState,
  type CaseSummary,
  type FlagLevel,
} from '../contracts/index.ts';
import {
  casesDb,
  isoOrNull,
  type CaseContext,
  type CaseDependencies,
  type Reach,
  type Tables,
  type Tx,
} from './context.ts';

type Eb = ExpressionBuilder<Tables, 'cases.case' | 'cases.service' | 'cases.client'>;

/** The cases a member can open, with the person and the service of each. */
export const casesFrom = (tx: Tx) =>
  casesDb(tx)
    .selectFrom('cases.case')
    .innerJoin('cases.service', 'cases.service.id', 'cases.case.service_id')
    .innerJoin('cases.client', 'cases.client.id', 'cases.case.client_id');

export type CasesFrom = ReturnType<typeof casesFrom>;

const date = (eb: Eb, day: string) => eb.cast<Date>(eb.val(day), 'date');

/** The day a limit of the service was last kept to: anything before it is past the limit. */
const limit = (eb: Eb, today: string, days: 'wait_days' | 'contact_days' | 'review_days') =>
  eb.cast<Date>(eb(date(eb, today), '-', eb.ref(`cases.service.${days}`) as never), 'date');

/** Open, and due a review: on the day set for it, or a while after it opened. */
export const needsReview = (eb: Eb, today: string) =>
  eb.and([
    eb('cases.case.state', '=', 'open'),
    eb.or([
      eb('cases.case.review_on', '<=', date(eb, today)),
      eb.and([
        eb('cases.case.review_on', 'is', null),
        eb('cases.case.opened_on', '<=', limit(eb, today, 'review_days')),
      ]),
    ]),
  ]);

/** Past a limit its service sets: still waiting, out of touch, or due a review. */
export const isLate = (eb: Eb, today: string) =>
  eb.or([
    eb.and([
      eb('cases.case.state', 'in', ['referred', 'waiting']),
      eb('cases.case.referred_on', '<', limit(eb, today, 'wait_days')),
    ]),
    eb.and([
      eb('cases.case.state', '=', 'open'),
      eb(
        eb.cast<Date>(eb.fn.coalesce('cases.case.last_contact_at', 'cases.case.opened_on'), 'date'),
        '<',
        limit(eb, today, 'contact_days'),
      ),
    ]),
    needsReview(eb, today),
  ]);

export const hasFlag = (eb: Eb, level: FlagLevel) =>
  eb.exists(
    eb
      .selectFrom('cases.flag as f')
      .select('f.id')
      .whereRef('f.case_id', '=', 'cases.case.id')
      .where('f.ended_on', 'is', null)
      .where('f.level', '=', level),
  );

const hasNobody = (eb: Eb) =>
  eb.not(
    eb.exists(
      eb
        .selectFrom('cases.case_access as a')
        .select('a.id')
        .whereRef('a.case_id', '=', 'cases.case.id')
        .where('a.kind', '=', 'assigned'),
    ),
  );

const live = (eb: Eb) => eb('cases.case.state', 'in', ['referred', 'waiting', 'open']);

export const attention = (eb: Eb, only: CaseAttention, today: string) =>
  ({
    late: () => isLate(eb, today),
    review: () => needsReview(eb, today),
    flagged: () => eb.and([live(eb), hasFlag(eb, 'serious')]),
    nobody: () => eb.and([live(eb), hasNobody(eb)]),
  })[only]();

export const within = (query: CasesFrom, reach: Reach): CasesFrom =>
  query.where((eb) => reach(eb as never) as never);

export const count = async (query: CasesFrom): Promise<number> =>
  (
    await query
      .select((eb) => eb.cast<number>(eb.fn.countAll(), 'integer').as('n'))
      .executeTakeFirstOrThrow()
  ).n;

/** The columns of a row. */
export const asRows = (query: CasesFrom, today: string) =>
  query.select((eb) => [
    'cases.case.id',
    'cases.case.reference',
    'cases.case.state',
    'cases.case.priority',
    'cases.case.restricted',
    'cases.case.erased_at',
    'cases.case.last_contact_at',
    'cases.case.client_id',
    'cases.client.given_name',
    'cases.client.family_name',
    'cases.client.known_as',
    'cases.service.id as service_id',
    'cases.service.name as service_name',
    eb.cast<string>('cases.case.referred_on', 'text').as('referred_on'),
    eb.cast<string | null>('cases.case.review_on', 'text').as('review_on'),
    eb
      .selectFrom('cases.appointment as p')
      .whereRef('p.case_id', '=', 'cases.case.id')
      .where('p.state', '=', 'booked')
      .where((p) => p('p.starts_at', '>=', p.fn<Date>('now', [])))
      .select((p) => p.fn.min('p.starts_at').as('at'))
      .as('next_at'),
    isLate(eb, today).as('late'),
  ]);

export type Row = Awaited<ReturnType<ReturnType<typeof asRows>['execute']>>[number];

export const nameOf = (row: {
  readonly given_name: string;
  readonly family_name: string;
  readonly known_as: string;
}): string => `${row.known_as === '' ? row.given_name : row.known_as} ${row.family_name}`.trim();

/** The rows as they are shown, with whose caseload each is in and its most serious concern. */
export async function toSummaries<Context extends CaseContext>(
  deps: CaseDependencies<Context>,
  tx: Tx,
  rows: readonly Row[],
): Promise<CaseSummary[]> {
  if (rows.length === 0) return [];
  const ids = rows.map(({ id }) => id);
  const db = casesDb(tx);
  const [assigned, flags, teams] = await Promise.all([
    db
      .selectFrom('cases.case_access')
      .select(['case_id', 'membership_id', 'team_id'])
      .where('case_id', 'in', ids)
      .where('kind', '=', 'assigned')
      .orderBy('created_at')
      .orderBy('id')
      .execute(),
    db
      .selectFrom('cases.flag')
      .select(['case_id', 'level'])
      .distinct()
      .where('case_id', 'in', ids)
      .where('ended_on', 'is', null)
      .execute(),
    deps.teams(tx),
  ]);
  const names = await deps.memberNames(
    tx,
    assigned.flatMap(({ membership_id: member }) => (member === null ? [] : [member])),
  );
  const teamName = new Map(teams.map(({ id, name }) => [id, name]));
  return rows.map((row) => {
    const levels = flags.filter((flag) => flag.case_id === row.id).map(({ level }) => level);
    return {
      id: row.id,
      reference: row.reference,
      clientName: row.erased_at === null ? nameOf(row) : '',
      service: { id: row.service_id, name: row.service_name },
      state: row.state as CaseState,
      priority: row.priority,
      referredOn: row.referred_on,
      assigned: assigned
        .filter(({ case_id: of }) => of === row.id)
        .flatMap(({ membership_id: member, team_id: team }) => {
          const name = member === null ? teamName.get(team ?? '') : names.get(member);
          return name === undefined || name === null ? [] : [name];
        }),
      flag: [...flagLevels].reverse().find((level) => levels.includes(level)) ?? null,
      lastContactAt: isoOrNull(row.last_contact_at),
      nextAppointmentAt: isoOrNull(row.next_at),
      reviewOn: row.review_on,
      late: Boolean(row.late) && row.erased_at === null,
      restricted: row.restricted,
      erased: row.erased_at !== null,
    };
  });
}

/** Rows for a list, each recorded as read: a name on a list is a reading of the case (ADR 0081). */
export async function listed<Context extends CaseContext>(
  deps: CaseDependencies<Context>,
  tx: Tx,
  context: Context,
  rows: readonly Row[],
): Promise<CaseSummary[]> {
  const summaries = await toSummaries(deps, tx, rows);
  for (const { id } of summaries) {
    await context.audit.read({ action: 'cases.case.listed', entityId: id });
  }
  return summaries;
}
