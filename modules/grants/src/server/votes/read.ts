// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading votes for staff. Turnout while voting is open is the number of
// ballots each day and nothing more; the database hides the ballots and who
// has voted until it closes.

import { funderToday } from '@pixel-scientists/db';
import type { Currency } from '@pixel-scientists/domain/platform';
import { LANGUAGE, searchKey } from '@pixel-scientists/domain/platform';

import { VOTE_PAGE_SIZE, voteNeeds } from '../../contracts/index.ts';
import type {
  CountedOption,
  Outcome,
  VoteCount,
  VoteDetail,
  VoteList,
  VoteNeed,
  VoteOption,
  VoteQuery,
  VoteRow,
  VoteState,
} from '../../contracts/index.ts';
import { applicantNames, applicantParty } from '../applicants.ts';
import { namesOf } from '../assessment/names.ts';
import { portalBase } from '../portal-link.ts';
import { localAt } from '../programme/time.ts';
import type { Tx } from '../programme/tables.ts';
import { needsOf, toFinish, voteState } from './state.ts';
import { voteDb, type LinkState, type VoteRecord } from './tables.ts';

const VOTE = [
  'id',
  'round_id',
  'title',
  'introduction',
  'eligibility',
  'kind',
  'max_choices',
  'budget_minor',
  'opens_at',
  'closes_at',
  'timezone',
  'sign_up',
  'postcode_areas',
  'keep_voters_days',
  'status',
  'outcome_note',
  'reminded_at',
  'updated_by',
  'updated_at',
] as const;

export async function databaseClock(tx: Tx): Promise<Date> {
  const { now } = await tx
    .selectNoFrom((eb) => eb.fn<Date>('now', []).as('now'))
    .executeTakeFirstOrThrow();
  return now;
}

/** The vote, locked for a change that depends on what it says now. */
export function voteById(tx: Tx, id: string, lock = false): Promise<VoteRecord | undefined> {
  const query = voteDb(tx).selectFrom('grants.vote').select(VOTE).where('id', '=', id);
  return (lock ? query.forUpdate() : query).executeTakeFirst();
}

export interface OptionRecord {
  readonly id: string;
  readonly application_id: string;
  readonly title: string;
  readonly summary: string;
  readonly cost_minor: string | null;
  readonly agreed: boolean;
  readonly goes_forward: boolean | null;
  readonly outcome_reason: string;
  readonly updated_at: Date;
  readonly organisation_id: string | null;
  readonly applicant_person_id: string;
  readonly withdrawn: boolean;
  /** What its applicant has been told, and null until they have. */
  readonly decision: Outcome | null;
}

/** The ballot paper in its own order, with each project's applicant and the decision they have been told. */
export function optionsOf(tx: Tx, voteId: string): Promise<OptionRecord[]> {
  return voteDb(tx)
    .selectFrom('grants.vote_option as o')
    .innerJoin('grants.application as a', 'a.id', 'o.application_id')
    .select((eb) => [
      'o.id',
      'o.application_id',
      'o.title',
      'o.summary',
      'o.cost_minor',
      'o.agreed',
      'o.goes_forward',
      'o.outcome_reason',
      'o.updated_at',
      'a.organisation_id',
      'a.applicant_person_id',
      eb('a.status', '=', 'withdrawn').$castTo<boolean>().as('withdrawn'),
      eb
        .selectFrom('grants.decision as d')
        .select('d.outcome')
        .whereRef('d.application_id', '=', 'a.id')
        .where('d.released_at', 'is not', null)
        .as('decision'),
    ])
    .where('o.vote_id', '=', voteId)
    .orderBy('o.position')
    .execute();
}

/** When any of the ballot last changed. Moving one writes the ones it passes, and a new one is the newest. */
const newest = (options: readonly OptionRecord[]): Date | null =>
  options.reduce<Date | null>(
    (last, { updated_at: at }) => (last === null || at > last ? at : last),
    null,
  );

/** The same for a save of the order, with the vote held first as every change to its ballot holds it (ADR 0089). */
export async function voteOrderChange(
  tx: Tx,
  { voteId = '' }: Readonly<Record<string, string>>,
): Promise<Date | null> {
  const vote = await voteById(tx, voteId, true);
  return vote === undefined ? null : newest(await optionsOf(tx, vote.id));
}

/** Everybody on the register, by how they got there and whether they have a link. */
export async function registerOf(tx: Tx, voteId: string) {
  const groups = await voteDb(tx)
    .selectFrom('grants.vote_voter')
    .select((eb) => [
      'route',
      'link_state',
      eb('email', 'is not', null).$castTo<boolean>().as('reachable'),
      eb.fn.countAll<string>().as('voters'),
    ])
    .where('vote_id', '=', voteId)
    .where('removed', '=', false)
    .groupBy(['route', 'link_state', (eb) => eb('email', 'is not', null)])
    .execute();
  const total = (keep: (group: (typeof groups)[number]) => boolean) =>
    groups.filter(keep).reduce((sum, group) => sum + Number(group.voters), 0);
  const unsent = (...states: LinkState[]) =>
    total((g) => g.route === 'list' && g.reachable && states.includes(g.link_state));
  return {
    voters: total(() => true),
    listed: total((g) => g.route === 'list'),
    signedUp: total((g) => g.route === 'sign_up'),
    codes: total((g) => g.route === 'code'),
    waiting: unsent('none'),
    sending: unsent('waiting'),
    failed: unsent('failed'),
  };
}

const memberOf = (id: string, names: ReadonlyMap<string, string | null>) => ({
  membershipId: id,
  name: names.get(id) ?? null,
});

export async function voteDetail(
  tx: Tx,
  vote: VoteRecord,
  portalOrigin: string,
): Promise<VoteDetail> {
  const db = voteDb(tx);
  const [now, base, round, options, register, days, counts] = await Promise.all([
    databaseClock(tx),
    portalBase(tx, portalOrigin),
    db
      .selectFrom('grants.round as r')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select(['r.id', 'r.title', 'r.currency', 'p.id as programme_id', 'p.title as programme'])
      .where('r.id', '=', vote.round_id)
      .executeTakeFirstOrThrow(),
    optionsOf(tx, vote.id),
    registerOf(tx, vote.id),
    db
      .selectFrom('grants.vote_day')
      .select((eb) => [eb.cast<string>('day', 'text').as('day'), 'ballots'])
      .where('vote_id', '=', vote.id)
      .orderBy('day')
      .execute(),
    db
      .selectFrom('grants.vote_count')
      .selectAll()
      .where('vote_id', '=', vote.id)
      .orderBy('number', 'desc')
      .execute(),
  ]);
  const [applicants, members] = await Promise.all([
    applicantNames(tx, options.map(applicantParty)),
    namesOf(tx, [vote.updated_by, ...counts.map((count) => count.counted_by)]),
  ]);
  return {
    id: vote.id,
    title: vote.title,
    introduction: vote.introduction,
    eligibility: vote.eligibility,
    round: { id: round.id, title: round.title },
    programme: { id: round.programme_id, title: round.programme },
    kind: vote.kind,
    maxChoices: vote.max_choices,
    budgetMinor: vote.budget_minor === null ? null : Number(vote.budget_minor),
    currency: round.currency as Currency,
    opensAt: localAt(vote.timezone, vote.opens_at),
    closesAt: localAt(vote.timezone, vote.closes_at),
    timeZone: vote.timezone,
    signUp: vote.sign_up,
    postcodeAreas: vote.postcode_areas,
    keepVotersDays: vote.keep_voters_days,
    state: voteState(vote, now),
    publicUrl: `${base}/votes/${vote.id}`,
    options: options.map((option): VoteOption => ({
      id: option.id,
      submission: {
        id: option.application_id,
        applicant: applicants.get(applicantParty(option)) ?? '',
      },
      title: option.title,
      summary: option.summary,
      costMinor: option.cost_minor === null ? null : Number(option.cost_minor),
      agreed: option.agreed,
      outcome:
        option.goes_forward === null
          ? null
          : { goesForward: option.goes_forward, reason: option.outcome_reason },
      decisionReleased: option.decision !== null,
      ...(option.decision === null ? {} : { decision: option.decision }),
      ...(option.withdrawn ? { withdrawn: true } : {}),
      updatedAt: option.updated_at.toISOString(),
    })),
    optionsUpdatedAt: newest(options)?.toISOString() ?? null,
    register: { ...register, remindedAt: vote.reminded_at?.toISOString() ?? null },
    turnout: days,
    toFinish: vote.status === 'draft' ? toFinish(vote, options, register.voters, now) : [],
    counts: counts.map((count): VoteCount => ({
      number: count.number,
      countedAt: count.counted_at.toISOString(),
      countedBy: memberOf(count.counted_by, members),
      voters: count.voters,
      ballots: count.ballots,
      agrees: count.ballots === count.marks && count.ballots === count.audited,
      results: count.results as CountedOption[],
      digest: count.digest.toString('hex'),
    })),
    outcomeNote: vote.outcome_note,
    updatedBy: memberOf(vote.updated_by, members),
    updatedAt: vote.updated_at.toISOString(),
  };
}

const stateOrder: Record<VoteState, number> = {
  open: 0,
  closed: 1,
  counted: 2,
  confirmed: 3,
  upcoming: 4,
  draft: 5,
  published: 6,
  cancelled: 7,
};

/**
 * Every vote, a query for each table however many there are. What needs
 * doing is counted before the filters cut the rows, so the figures at the
 * top stay still while someone narrows the list.
 */
export async function voteList(tx: Tx, query: VoteQuery): Promise<VoteList> {
  const db = voteDb(tx);
  const [now, today, votes, options, voters, days, counts] = await Promise.all([
    databaseClock(tx),
    funderToday(tx),
    db
      .selectFrom('grants.vote as v')
      .innerJoin('grants.round as r', 'r.id', 'v.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select([
        'v.id',
        'v.title',
        'v.kind',
        'v.status',
        'v.opens_at',
        'v.closes_at',
        'v.timezone',
        'r.id as round_id',
        'r.title as round_title',
        'p.id as programme_id',
        'p.title as programme_title',
      ])
      .execute(),
    db
      .selectFrom('grants.vote_option as o')
      .innerJoin('grants.application as a', 'a.id', 'o.application_id')
      .select((eb) => [
        'o.vote_id',
        eb.fn.countAll<string>().as('options'),
        eb.fn
          .countAll<string>()
          .filterWhere(
            eb.and([
              eb('a.status', '<>', 'withdrawn'),
              eb.not(
                eb.exists(
                  eb
                    .selectFrom('grants.decision as d')
                    .select('d.id')
                    .whereRef('d.application_id', '=', 'o.application_id')
                    .where('d.released_at', 'is not', null),
                ),
              ),
            ]),
          )
          .as('undecided'),
      ])
      .groupBy('o.vote_id')
      .execute(),
    db
      .selectFrom('grants.vote_voter')
      .select((eb) => [
        'vote_id',
        eb.fn.countAll<string>().as('voters'),
        eb.fn
          .countAll<string>()
          .filterWhere(
            eb.and([
              eb('route', '=', 'list'),
              eb('email', 'is not', null),
              eb('link_state', '=', 'none'),
            ]),
          )
          .as('waiting'),
      ])
      .where('removed', '=', false)
      .groupBy('vote_id')
      .execute(),
    db
      .selectFrom('grants.vote_day')
      .select((eb) => ['vote_id', eb.cast<string>('day', 'text').as('day'), 'ballots'])
      .execute(),
    // The register goes in time, so how many could vote comes from the count once there is one.
    db
      .selectFrom('grants.vote_count')
      .distinctOn('vote_id')
      .select(['vote_id', 'voters'])
      .orderBy('vote_id')
      .orderBy('number', 'desc')
      .execute(),
  ]);
  const optionsBy = new Map(options.map((row) => [row.vote_id, row]));
  const votersBy = new Map(voters.map((row) => [row.vote_id, row]));
  const countedBy = new Map(counts.map((row) => [row.vote_id, row.voters]));
  const ballotsBy = new Map<string, number>();
  for (const { vote_id, ballots } of days) {
    ballotsBy.set(vote_id, (ballotsBy.get(vote_id) ?? 0) + ballots);
  }
  const lastYear = `${String(Number(today.slice(0, 4)) - 1)}${today.slice(4)}`;

  const all = votes.map((vote) => {
    const row: VoteRow = {
      id: vote.id,
      title: vote.title,
      round: { id: vote.round_id, title: vote.round_title },
      programme: { id: vote.programme_id, title: vote.programme_title },
      kind: vote.kind,
      state: voteState(vote, now),
      opensAt: localAt(vote.timezone, vote.opens_at),
      closesAt: localAt(vote.timezone, vote.closes_at),
      options: Number(optionsBy.get(vote.id)?.options ?? 0),
      voters: countedBy.get(vote.id) ?? Number(votersBy.get(vote.id)?.voters ?? 0),
      ballots: ballotsBy.get(vote.id) ?? 0,
      needs: needsOf(
        vote,
        {
          waiting: Number(votersBy.get(vote.id)?.waiting ?? 0),
          undecided: Number(optionsBy.get(vote.id)?.undecided ?? 0),
        },
        now,
      ),
    };
    return { row, closes: vote.closes_at };
  });

  const words = searchKey(query.q ?? '');
  const matching = all
    .filter(
      ({ row }) =>
        (words === '' ||
          [row.title, row.round.title, row.programme.title].some((text) =>
            searchKey(text).includes(words),
          )) &&
        (query.programme === undefined || row.programme.id === query.programme) &&
        (query.state === undefined || row.state === query.state) &&
        (query.need === undefined || row.needs.includes(query.need)),
    )
    .sort(
      (a, b) =>
        stateOrder[a.row.state] - stateOrder[b.row.state] ||
        (stateOrder[a.row.state] >= stateOrder.published ? -1 : 1) *
          (a.closes.getTime() - b.closes.getTime()) ||
        a.row.title.localeCompare(b.row.title, LANGUAGE),
    )
    .map(({ row }) => row);
  const pages = Math.max(1, Math.ceil(matching.length / VOTE_PAGE_SIZE));
  const page = Math.min(Number(query.page ?? 1), pages);

  const programmes = new Map(all.map(({ row }) => [row.programme.id, row.programme]));
  const needs = Object.keys(voteNeeds) as VoteNeed[];
  return {
    totals: {
      votes: all.length,
      open: all.filter(({ row }) => row.state === 'open').length,
      ballots: days.reduce((sum, { ballots }) => sum + ballots, 0),
      ballotsLastYear: days
        .filter(({ day }) => day > lastYear)
        .reduce((sum, { ballots }) => sum + ballots, 0),
      needs: Object.fromEntries(
        needs.map((need) => [need, all.filter(({ row }) => row.needs.includes(need)).length]),
      ) as VoteList['totals']['needs'],
    },
    history: all
      .filter(({ row, closes }) => row.state !== 'cancelled' && row.ballots > 0 && closes <= now)
      .sort((a, b) => a.closes.getTime() - b.closes.getTime())
      .slice(-12)
      .map(({ row }) => ({
        id: row.id,
        title: row.title,
        closedOn: row.closesAt.slice(0, 10),
        voters: row.voters,
        ballots: row.ballots,
      })),
    programmes: [...programmes.values()].sort((a, b) => a.title.localeCompare(b.title, LANGUAGE)),
    votes: matching.slice((page - 1) * VOTE_PAGE_SIZE, page * VOTE_PAGE_SIZE),
    matching: matching.length,
    page,
    pages,
  };
}
