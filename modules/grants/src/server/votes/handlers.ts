// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Community votes for staff (#119, ADR 0068), matched with their contracts
// in apps/api/src/modules.ts. The database keeps the rules that matter most
// (one ballot each, a closing time that never moves back, ballots hidden
// until then) whatever these handlers do; they check first, so staff read a
// sentence and not a refusal from a trigger.
//
// Nothing here records or releases a decision (architecture rule 9).

import type { AuditChanges } from '@pixel-scientists/db';
import { messages } from '@pixel-scientists/domain/platform';
import { applicantsMatching } from '@pixel-scientists/party/server';

import { countBallots, passedOver, VOTE_LIMITS, voteMessages } from '../../contracts/index.ts';
import type {
  CodesBody,
  CountedOption,
  GrantsAuditAction,
  VoteCandidate,
  VoteDetail,
  VoteList,
  VoteMove,
  VoteBody,
  VoteOptionBody,
  VoteOutcomeBody,
  VoteQuery,
  VoterList,
  VoterQuery,
  VotersBody,
} from '../../contracts/index.ts';
import { applicantNames, applicantParty } from '../applicants.ts';
import { earlierWords } from '../changed-lines.ts';
import type { GrantsContext, GrantsDependencies } from '../programme/context.ts';
import { instantAt, localAt } from '../programme/time.ts';
import type { Tx } from '../programme/tables.ts';
import { sha256 } from './keys.ts';
import { databaseClock, optionsOf, registerOf, voteById, voteDetail, voteList } from './read.ts';
import type { OptionRecord } from './read.ts';
import { addCodes, addListed, listRegister, takeOff } from './register.ts';
import { toFinish, votersMayJoin, voteState } from './state.ts';
import { voteDb, type VoteRecord } from './tables.ts';

type OneVote = { params: { voteId: string } };
type OneOption = { params: { voteId: string; voteOptionId: string } };

export interface VoteArgs<I> {
  readonly tx: Tx;
  readonly context: GrantsContext & { readonly requestId: string };
  readonly input: I;
}

export interface VoteDependencies extends Pick<
  GrantsDependencies,
  'notFound' | 'refuse' | 'tenantTimeZone'
> {
  /** The portal's origin, where the voting page is. */
  readonly portalOrigin: string;
  /** Queues the job that finds who to email, in the request's transaction. */
  queueVoteLinks(
    tx: Tx,
    ask: { readonly voteId: string; readonly to: 'waiting' | 'not_voted' },
    by: { readonly requestId: string; readonly membershipId: string },
  ): Promise<void>;
}

// The audited fields, by their classified column ids.
const STATUS = 'grants.vote.status';
const ROUND = 'grants.vote.round_id';
const CLOSES = 'grants.vote.closes_at';
const OPTION = 'grants.vote_option.id';
const APPLICATION = 'grants.vote_option.application_id';
const AGREED = 'grants.vote_option.agreed';
const FORWARD = 'grants.vote_option.goes_forward';
const VOTER = 'grants.vote_voter.id';
const BATCH = 'grants.vote_voter.batch';
const LINK = 'grants.vote_voter.link_state';
const COUNT = 'grants.vote_count.number';
const BALLOTS = 'grants.vote_count.ballots';

const DAY = 24 * 60 * 60 * 1000;

/** Each of the columns that changes, with what it said before. */
function changesOf<T extends Readonly<Record<string, string | number | boolean | null>>>(
  table: 'grants.vote' | 'grants.vote_option',
  before: T,
  after: T,
): AuditChanges {
  return Object.fromEntries(
    Object.keys(before)
      .filter((column) => before[column] !== after[column])
      .map((column) => [
        `${table}.${column}`,
        { before: before[column] ?? null, after: after[column] ?? null },
      ]),
  );
}

/** What staff set a vote up with, as its history says it. */
const voteValues = (
  vote: Omit<
    VoteRecord,
    | 'id'
    | 'round_id'
    | 'timezone'
    | 'status'
    | 'outcome_note'
    | 'reminded_at'
    | 'updated_by'
    | 'updated_at'
  >,
  zone: string,
) => ({
  title: vote.title,
  introduction: vote.introduction,
  eligibility: vote.eligibility,
  kind: vote.kind,
  max_choices: vote.max_choices,
  budget_minor: vote.budget_minor,
  opens_at: localAt(zone, vote.opens_at),
  closes_at: localAt(zone, vote.closes_at),
  sign_up: vote.sign_up,
  postcode_areas: vote.postcode_areas.join(', '),
  keep_voters_days: vote.keep_voters_days,
});

/**
 * What the outcome said of each submission whose answer changes, for the
 * vote's own history (ADR 0141): there is a reason for each, and a list in
 * the log holds twenty.
 */
const outcomeWords = (
  options: readonly OptionRecord[],
  answers: ReadonlyMap<string, { readonly goesForward: boolean; readonly reason: string }>,
): string =>
  options
    .filter(({ id, goes_forward: forward, outcome_reason: reason }) => {
      const answer = answers.get(id);
      return forward !== null && (answer?.goesForward !== forward || answer.reason !== reason);
    })
    .map(
      ({ title, goes_forward: forward, outcome_reason: reason }) =>
        `${title}: ${forward === true ? 'goes forward' : 'does not go forward'}${reason === '' ? '' : `. ${reason}`}`,
    )
    .join('\n');

/** SHA-256 over the vote and its ballots in one fixed order, so the same ballots always give the same digest. */
export function ballotDigest(
  voteId: string,
  ballots: readonly (readonly string[])[],
): Promise<Buffer> {
  const lines = ballots.map((choices) => choices.join(',')).sort();
  return sha256([voteId, ...lines].join('\n'));
}

export function voteHandlers(deps: VoteDependencies) {
  const refuse = (field: string, message: string, status: 400 | 409 = 400) =>
    deps.refuse(status, message, [{ field, message }]);
  const refuseState = (message: string) => deps.refuse(409, message);

  async function found(tx: Tx, id: string, lock = false): Promise<VoteRecord> {
    const vote = await voteById(tx, id, lock);
    if (vote === undefined) throw deps.notFound();
    return vote;
  }

  const show = async (tx: Tx, id: string): Promise<VoteDetail> =>
    voteDetail(tx, await found(tx, id), deps.portalOrigin);

  /** The vote, locked, once what voters see may still change. */
  async function draft(tx: Tx, id: string): Promise<VoteRecord> {
    const vote = await found(tx, id, true);
    if (vote.status !== 'draft') throw refuseState(voteMessages.notDraft);
    return vote;
  }

  const record = (
    context: GrantsContext,
    action: GrantsAuditAction,
    voteId: string,
    changes: AuditChanges = {},
    earlier: Readonly<Record<string, string>> = {},
  ) => context.audit.record({ action, entityId: voteId, changes, earlier });

  /** The body as columns, with its times read on the clock voters use. */
  function columns(body: VoteBody, zone: string) {
    const opens = instantAt(zone, body.opensAt);
    const closes = instantAt(zone, body.closesAt);
    if (opens === null || closes === null) {
      throw deps.refuse(400, messages.fixFields, [
        ...(opens === null ? [{ field: 'body.opensAt', message: voteMessages.notOnClock }] : []),
        ...(closes === null ? [{ field: 'body.closesAt', message: voteMessages.notOnClock }] : []),
      ]);
    }
    return {
      title: body.title,
      introduction: body.introduction,
      eligibility: body.eligibility,
      kind: body.kind,
      max_choices: body.kind === 'several' || body.kind === 'ranked' ? body.maxChoices : null,
      budget_minor: body.kind === 'budget' ? String(body.budgetMinor) : null,
      opens_at: opens,
      closes_at: closes,
      sign_up: body.signUp,
      postcode_areas: [...new Set(body.postcodeAreas)],
      keep_voters_days: body.keepVotersDays,
    };
  }

  function listVotes({ tx, input }: VoteArgs<{ query: VoteQuery }>): Promise<VoteList> {
    return voteList(tx, input.query);
  }

  async function createVote({
    tx,
    context,
    input: { params, body },
  }: VoteArgs<{
    params: { roundId: string };
    body: VoteBody;
  }>): Promise<VoteDetail> {
    const db = voteDb(tx);
    const round = await db
      .selectFrom('grants.round')
      .select(['id', 'timezone'])
      .where('id', '=', params.roundId)
      .executeTakeFirst();
    if (round === undefined) throw deps.notFound();
    const { id } = await db
      .insertInto('grants.vote')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        round_id: round.id,
        timezone: round.timezone,
        ...columns(body, round.timezone),
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await record(context, 'grants.vote.created', id, { [ROUND]: { after: round.id } });
    return show(tx, id);
  }

  const getVote = ({ tx, input }: Omit<VoteArgs<OneVote>, 'context'>): Promise<VoteDetail> =>
    show(tx, input.params.voteId);

  async function updateVote({
    tx,
    context,
    input: { params, body },
  }: VoteArgs<OneVote & { body: VoteBody }>): Promise<VoteDetail> {
    const vote = await draft(tx, params.voteId);
    const values = columns(body, vote.timezone);
    await voteDb(tx)
      .updateTable('grants.vote')
      .set({ ...values, updated_by: context.membership.id })
      .where('id', '=', vote.id)
      .execute();
    await record(
      context,
      'grants.vote.changed',
      vote.id,
      changesOf('grants.vote', voteValues(vote, vote.timezone), voteValues(values, vote.timezone)),
    );
    return show(tx, vote.id);
  }

  /** Waits for every ballot on its way, and holds back the next, until this request is done. */
  async function holdBallots(tx: Tx, voteId: string): Promise<void> {
    await tx
      .selectNoFrom((eb) =>
        eb
          .fn('pg_advisory_xact_lock', [
            eb.fn<string>('hashtextextended', [eb.val(`grants.vote:${voteId}`), eb.lit(0)]),
          ])
          .as('held'),
      )
      .execute();
  }

  async function moveVote({
    tx,
    context,
    input: { params, body },
  }: VoteArgs<OneVote & { body: VoteMove }>): Promise<VoteDetail> {
    if (body.to === 'closed') await holdBallots(tx, params.voteId);
    const vote = await found(tx, params.voteId, true);
    const now = await databaseClock(tx);
    const state = voteState(vote, now);
    const db = voteDb(tx);
    const by = { updated_by: context.membership.id };
    const update = () => db.updateTable('grants.vote').where('id', '=', vote.id);
    if (state === 'published') throw refuseState(voteMessages.published);
    if (state === 'cancelled') throw refuseState(voteMessages.cancelled);

    if (body.to === 'set') {
      if (state !== 'draft') throw refuseState(voteMessages.notDraft);
      const [options, register] = await Promise.all([
        optionsOf(tx, vote.id),
        registerOf(tx, vote.id),
      ]);
      const problems = toFinish(vote, options, register.voters, now);
      if (problems.length > 0) {
        throw deps.refuse(
          409,
          voteMessages.notReady,
          problems.map((message) => ({ field: 'body.to', message })),
        );
      }
      await update()
        .set({ status: 'set', ...by })
        .execute();
    } else if (body.to === 'draft') {
      if (state !== 'upcoming') throw refuseState(voteMessages.opened);
      await update()
        .set({ status: 'draft', ...by })
        .execute();
    } else if (body.to === 'cancelled') {
      await update()
        .set({ status: 'cancelled', ...by })
        .execute();
    } else if (body.to === 'closed') {
      if (state !== 'open') throw refuseState(voteMessages.notOpen);
      await update()
        .set((eb) => ({ closes_at: eb.fn<Date>('now', []), ...by }))
        .execute();
    } else {
      if (state !== 'open' && state !== 'upcoming') throw refuseState(voteMessages.registerClosed);
      const closes = instantAt(vote.timezone, body.closesAt);
      if (closes === null) throw refuse('body.closesAt', voteMessages.notOnClock);
      if (closes <= vote.closes_at) throw refuse('body.closesAt', voteMessages.closesLater);
      await update()
        .set({ closes_at: closes, ...by })
        .execute();
      await record(context, 'grants.vote.moved', vote.id, {
        [CLOSES]: {
          before: localAt(vote.timezone, vote.closes_at),
          after: localAt(vote.timezone, closes),
        },
      });
      return show(tx, vote.id);
    }
    await record(
      context,
      'grants.vote.moved',
      vote.id,
      body.to === 'closed'
        ? { [CLOSES]: { before: vote.closes_at.toISOString(), after: now.toISOString() } }
        : { [STATUS]: { before: vote.status, after: body.to } },
    );
    return show(tx, vote.id);
  }

  async function listVoteCandidates({
    tx,
    input: { params, query },
  }: VoteArgs<OneVote & { query: { q?: string | undefined } }>): Promise<{
    candidates: VoteCandidate[];
    more: boolean;
  }> {
    const vote = await found(tx, params.voteId);
    const words = query.q ?? '';
    let rows = voteDb(tx)
      .selectFrom('grants.application as a')
      .innerJoin('grants.stage as s', 's.id', 'a.stage_id')
      .select([
        'a.id',
        'a.organisation_id',
        'a.applicant_person_id',
        'a.submitted_at',
        's.name as stage',
      ])
      .where('a.round_id', '=', vote.round_id)
      .where('a.status', '=', 'submitted')
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('grants.vote_option as o')
              .select('o.id')
              .whereRef('o.application_id', '=', 'a.id')
              .where('o.vote_id', '=', vote.id),
          ),
        ),
      )
      .orderBy('a.submitted_at', 'desc')
      .orderBy('a.id')
      .limit(51);
    if (words !== '') {
      const parties = await applicantsMatching(tx, words);
      if (parties.length === 0) return { candidates: [], more: false };
      rows = rows.where((eb) =>
        eb(eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id'), 'in', parties),
      );
    }
    const list = await rows.execute();
    const names = await applicantNames(tx, list.map(applicantParty));
    return {
      candidates: list.slice(0, 50).map((row) => ({
        submissionId: row.id,
        applicant: names.get(applicantParty(row)) ?? '',
        stage: row.stage,
        submittedAt: row.submitted_at.toISOString(),
      })),
      more: list.length > 50,
    };
  }

  const optionColumns = (vote: VoteRecord, body: VoteOptionBody) => ({
    title: body.title,
    summary: body.summary,
    cost_minor: vote.kind === 'budget' && body.costMinor !== null ? String(body.costMinor) : null,
    agreed: body.agreed,
  });

  async function addVoteOption({
    tx,
    context,
    input: { params, body },
  }: VoteArgs<OneVote & { body: VoteOptionBody & { submissionId: string } }>): Promise<VoteDetail> {
    const vote = await draft(tx, params.voteId);
    const options = await optionsOf(tx, vote.id);
    if (options.length >= VOTE_LIMITS.options) throw refuseState(voteMessages.optionsFull);
    if (options.some((option) => option.application_id === body.submissionId)) {
      throw refuse('body.submissionId', voteMessages.optionTwice);
    }
    const db = voteDb(tx);
    const application = await db
      .selectFrom('grants.application')
      .select('id')
      .where('id', '=', body.submissionId)
      .where('round_id', '=', vote.round_id)
      .where('status', '=', 'submitted')
      .executeTakeFirst();
    if (application === undefined) throw refuse('body.submissionId', voteMessages.notInRound);
    const { id } = await db
      .insertInto('grants.vote_option')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        vote_id: vote.id,
        application_id: application.id,
        position: eb
          .selectFrom('grants.vote_option as last')
          .select((inner) =>
            inner(inner.fn.coalesce(inner.fn.max('last.position'), inner.lit(0)), '+', 1).as(
              'next',
            ),
          )
          .where('last.vote_id', '=', vote.id)
          .$asScalar()
          .$castTo<number>(),
        ...optionColumns(vote, body),
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await record(context, 'grants.vote.option_added', vote.id, {
      [OPTION]: { after: id },
      [APPLICATION]: { after: application.id },
      [AGREED]: { after: body.agreed },
    });
    return show(tx, vote.id);
  }

  async function orderVoteOptions({
    tx,
    context,
    input: { params, body },
  }: VoteArgs<OneVote & { body: { optionIds: string[] } }>): Promise<VoteDetail> {
    const vote = await draft(tx, params.voteId);
    const options = await optionsOf(tx, vote.id);
    const known = new Set(options.map(({ id }) => id));
    const asked = new Set(body.optionIds);
    if (
      asked.size !== body.optionIds.length ||
      asked.size !== known.size ||
      body.optionIds.some((id) => !known.has(id))
    ) {
      throw refuse('body.optionIds', voteMessages.optionOrder, 409);
    }
    // The constraint on positions is checked at the end, so two may meet on the way.
    for (const [index, id] of body.optionIds.entries()) {
      if (options[index]?.id === id) continue;
      await voteDb(tx)
        .updateTable('grants.vote_option')
        .set({ position: index + 1, updated_by: context.membership.id })
        .where('id', '=', id)
        .execute();
    }
    await record(
      context,
      'grants.vote.options_ordered',
      vote.id,
      { [OPTION]: { after: body.optionIds } },
      {
        'grants.vote_option.position': options
          .map(({ title }, index) => `${String(index + 1)}. ${title}`)
          .join('\n'),
      },
    );
    return show(tx, vote.id);
  }

  async function optionOf(tx: Tx, vote: VoteRecord, id: string) {
    const option = (await optionsOf(tx, vote.id)).find((row) => row.id === id);
    if (option === undefined) throw deps.notFound();
    return option;
  }

  async function changeVoteOption({
    tx,
    context,
    input: { params, body },
  }: VoteArgs<OneOption & { body: VoteOptionBody }>): Promise<VoteDetail> {
    const vote = await draft(tx, params.voteId);
    const option = await optionOf(tx, vote, params.voteOptionId);
    const values = optionColumns(vote, body);
    await voteDb(tx)
      .updateTable('grants.vote_option')
      .set({ ...values, updated_by: context.membership.id })
      .where('id', '=', option.id)
      .execute();
    const said = ({ title, summary, cost_minor }: Omit<typeof values, 'agreed'>) => ({
      title,
      summary,
      cost_minor,
    });
    await record(context, 'grants.vote.option_changed', vote.id, {
      [OPTION]: { after: option.id },
      [AGREED]: { before: option.agreed, after: body.agreed },
      ...changesOf('grants.vote_option', said(option), said(values)),
    });
    return show(tx, vote.id);
  }

  async function removeVoteOption({
    tx,
    context,
    input: { params },
  }: VoteArgs<OneOption>): Promise<VoteDetail> {
    const vote = await draft(tx, params.voteId);
    const option = await optionOf(tx, vote, params.voteOptionId);
    await voteDb(tx).deleteFrom('grants.vote_option').where('id', '=', option.id).execute();
    await record(context, 'grants.vote.option_removed', vote.id, {
      [OPTION]: { before: option.id },
      [APPLICATION]: { before: option.application_id },
    });
    return show(tx, vote.id);
  }

  async function listVoters({
    tx,
    input: { params, query },
  }: VoteArgs<OneVote & { query: VoterQuery }>): Promise<VoterList> {
    const vote = await found(tx, params.voteId);
    return listRegister(tx, vote, query, await databaseClock(tx));
  }

  /** The vote, locked, while people may still be put on its register, with the room left on it. */
  async function openRegister(tx: Tx, id: string): Promise<{ vote: VoteRecord; room: number }> {
    const vote = await found(tx, id, true);
    if (!votersMayJoin(voteState(vote, await databaseClock(tx)))) {
      throw refuseState(voteMessages.registerClosed);
    }
    const { voters } = await registerOf(tx, vote.id);
    return { vote, room: VOTE_LIMITS.voters - voters };
  }

  async function addVoters({
    tx,
    context,
    input: { params, body },
  }: VoteArgs<OneVote & { body: VotersBody }>): Promise<{
    added: number;
    already: number;
  }> {
    const { vote, room } = await openRegister(tx, params.voteId);
    if (body.voters.length > room) throw refuseState(voteMessages.registerFull);
    const added = await addListed(tx, vote.id, body.voters, context.membership.id);
    if (added.length > 0) {
      await record(context, 'grants.vote.voters_added', vote.id, { [VOTER]: { after: added } });
    }
    return { added: added.length, already: body.voters.length - added.length };
  }

  async function createVoteCodes({
    tx,
    context,
    input: { params, body },
  }: VoteArgs<OneVote & { body: CodesBody }>) {
    const { vote, room } = await openRegister(tx, params.voteId);
    if (body.codes > room) throw refuseState(voteMessages.registerFull);
    const { voters, codes } = await addCodes(tx, vote.id, body, context.membership.id);
    await record(context, 'grants.vote.codes_made', vote.id, {
      [VOTER]: { after: voters },
      [BATCH]: { after: body.batch },
    });
    return { codes };
  }

  async function removeVoter({
    tx,
    context,
    input: { params },
  }: VoteArgs<{ params: { voteId: string; voterId: string } }>): Promise<{
    removed: 'voter' | 'details';
  }> {
    const vote = await found(tx, params.voteId, true);
    const state = voteState(vote, await databaseClock(tx));
    const removed = await takeOff(
      tx,
      vote.id,
      params.voterId,
      state === 'draft' || state === 'upcoming' ? 'voter' : 'details',
    );
    if (!removed) throw deps.notFound();
    const what = state === 'draft' || state === 'upcoming' ? 'voter' : 'details';
    await record(
      context,
      what === 'voter' ? 'grants.vote.voter_removed' : 'grants.vote.voter_details_removed',
      vote.id,
      { [VOTER]: { before: params.voterId } },
    );
    return { removed: what };
  }

  async function sendVoteLinks({
    tx,
    context,
    input: { params, body },
  }: VoteArgs<OneVote & { body: { to: 'waiting' | 'not_voted' } }>): Promise<VoteDetail> {
    const vote = await found(tx, params.voteId, true);
    const now = await databaseClock(tx);
    const state = voteState(vote, now);
    const db = voteDb(tx);
    if (body.to === 'waiting') {
      if (state === 'draft') throw refuseState(voteMessages.notSet);
      if (!votersMayJoin(state)) throw refuseState(voteMessages.registerClosed);
      const asked = await db
        .updateTable('grants.vote_voter')
        .set({ link_state: 'waiting' })
        .where('vote_id', '=', vote.id)
        .where('route', '=', 'list')
        .where('email', 'is not', null)
        .where('link_state', '<>', 'sent')
        .returning('id')
        .execute();
      if (asked.length === 0) throw refuseState(voteMessages.nobodyWaiting);
      await record(context, 'grants.vote.links_sent', vote.id, { [LINK]: { after: 'waiting' } });
    } else {
      if (state !== 'open') throw refuseState(voteMessages.notOpen);
      if (vote.reminded_at !== null && now.getTime() - vote.reminded_at.getTime() < DAY) {
        throw refuseState(voteMessages.remindedToday);
      }
      await db
        .updateTable('grants.vote')
        .set({ reminded_at: now, updated_by: context.membership.id })
        .where('id', '=', vote.id)
        .execute();
      await record(context, 'grants.vote.reminded', vote.id);
    }
    await deps.queueVoteLinks(
      tx,
      { voteId: vote.id, to: body.to },
      { requestId: context.requestId, membershipId: context.membership.id },
    );
    return show(tx, vote.id);
  }

  async function countVote({ tx, context, input: { params } }: VoteArgs<OneVote>) {
    await holdBallots(tx, params.voteId);
    const vote = await found(tx, params.voteId, true);
    const state = voteState(vote, await databaseClock(tx));
    if (state === 'published') throw refuseState(voteMessages.published);
    if (state === 'cancelled') throw refuseState(voteMessages.cancelled);
    if (state !== 'closed' && state !== 'counted' && state !== 'confirmed') {
      throw refuseState(voteMessages.notClosed);
    }
    const db = voteDb(tx);
    const total = async (table: 'grants.vote_voter' | 'grants.vote_mark') => {
      const { rows } = await db
        .selectFrom(table)
        .select((eb) => eb.fn.countAll<string>().as('rows'))
        .where('vote_id', '=', vote.id)
        .executeTakeFirstOrThrow();
      return Number(rows);
    };
    const [options, ballots, marks, { audited }, last, { voters }] = await Promise.all([
      optionsOf(tx, vote.id),
      db
        .selectFrom('grants.vote_ballot')
        .select('choices')
        .where('vote_id', '=', vote.id)
        .execute(),
      total('grants.vote_mark'),
      db
        .selectFrom('app.audit_event')
        .select((eb) => eb.fn.countAll<string>().as('audited'))
        .where('action', '=', 'grants.vote.ballot_cast')
        .where('entity_id', '=', vote.id)
        .executeTakeFirstOrThrow(),
      db
        .selectFrom('grants.vote_count')
        .select(['number', 'voters'])
        .where('vote_id', '=', vote.id)
        .orderBy('number', 'desc')
        .limit(1)
        .executeTakeFirst(),
      registerOf(tx, vote.id),
    ]);
    const papers = ballots.map(({ choices }) => choices);
    const number = (last?.number ?? 0) + 1;
    const digest = await ballotDigest(vote.id, papers);
    await db
      .insertInto('grants.vote_count')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        vote_id: vote.id,
        number,
        // The register is deleted in time, so a later count keeps the size it had.
        voters: Math.max(voters, last?.voters ?? 0),
        marks,
        ballots: papers.length,
        audited: Number(audited),
        results: JSON.stringify(
          countBallots(
            { kind: vote.kind, maxChoices: vote.max_choices },
            options.map(({ id }) => id),
            papers,
          ),
        ),
        digest,
        counted_by: context.membership.id,
      }))
      .execute();
    if (vote.status === 'set') {
      await db
        .updateTable('grants.vote')
        .set({ status: 'counted', updated_by: context.membership.id })
        .where('id', '=', vote.id)
        .execute();
    }
    await record(context, 'grants.vote.counted', vote.id, {
      [COUNT]: { after: number },
      [BALLOTS]: { after: papers.length },
    });
    return show(tx, vote.id);
  }

  async function confirmVote({
    tx,
    context,
    input: { params, body },
  }: VoteArgs<OneVote & { body: VoteOutcomeBody }>): Promise<VoteDetail> {
    const vote = await found(tx, params.voteId, true);
    if (vote.status === 'published') throw refuseState(voteMessages.published);
    if (vote.status !== 'counted' && vote.status !== 'confirmed') {
      throw refuseState(voteMessages.countFirst);
    }
    const db = voteDb(tx);
    const [options, count] = await Promise.all([
      optionsOf(tx, vote.id),
      db
        .selectFrom('grants.vote_count')
        .select('results')
        .where('vote_id', '=', vote.id)
        .orderBy('number', 'desc')
        .limit(1)
        .executeTakeFirstOrThrow(),
    ]);
    const answers = new Map(body.options.map((option) => [option.optionId, option]));
    if (
      answers.size !== body.options.length ||
      answers.size !== options.length ||
      options.some(({ id }) => !answers.has(id))
    ) {
      throw refuse('body.options', voteMessages.chooseEach);
    }
    const forward = new Set(
      body.options.filter(({ goesForward }) => goesForward).map(({ optionId }) => optionId),
    );
    const gone = new Set(options.filter(({ withdrawn }) => withdrawn).map(({ id }) => id));
    if ([...forward].some((id) => gone.has(id))) {
      throw refuse('body.options', voteMessages.withdrawnForward);
    }
    const unexplained = passedOver(count.results as CountedOption[], forward).filter(
      (id) => !gone.has(id) && answers.get(id)?.reason === '',
    );
    if (unexplained.length > 0) {
      throw deps.refuse(
        400,
        messages.fixFields,
        unexplained.map((id) => ({
          field: `body.options.${String(body.options.findIndex(({ optionId }) => optionId === id))}.reason`,
          message: voteMessages.reasonNeeded,
        })),
      );
    }
    for (const { id } of options) {
      const answer = answers.get(id);
      if (answer === undefined) continue;
      await db
        .updateTable('grants.vote_option')
        .set({
          goes_forward: answer.goesForward,
          outcome_reason: answer.reason,
          updated_by: context.membership.id,
        })
        .where('id', '=', id)
        .execute();
    }
    await db
      .updateTable('grants.vote')
      .set({ status: 'confirmed', outcome_note: body.note, updated_by: context.membership.id })
      .where('id', '=', vote.id)
      .execute();
    await record(
      context,
      'grants.vote.confirmed',
      vote.id,
      {
        [STATUS]: { before: vote.status, after: 'confirmed' },
        [FORWARD]: {
          before: options.filter((option) => option.goes_forward === true).map(({ id }) => id),
          after: [...forward],
        },
        ...changesOf(
          'grants.vote',
          { outcome_note: vote.outcome_note },
          { outcome_note: body.note },
        ),
      },
      { 'grants.vote_option.outcome_reason': earlierWords(outcomeWords(options, answers)) },
    );
    return show(tx, vote.id);
  }

  async function publishVote({ tx, context, input: { params } }: VoteArgs<OneVote>) {
    const vote = await found(tx, params.voteId, true);
    if (vote.status === 'published') throw refuseState(voteMessages.published);
    if (vote.status !== 'confirmed') throw refuseState(voteMessages.confirmFirst);
    const options = await optionsOf(tx, vote.id);
    // One withdrawn is never decided, so it holds nobody up. It cannot be shown as going forward.
    if (options.some(({ withdrawn, goes_forward: forward }) => withdrawn && forward === true)) {
      throw refuseState(voteMessages.withdrawnSince);
    }
    if (options.some(({ withdrawn, decision }) => !withdrawn && decision === null)) {
      throw refuseState(voteMessages.undecided);
    }
    await voteDb(tx)
      .updateTable('grants.vote')
      .set({ status: 'published', updated_by: context.membership.id })
      .where('id', '=', vote.id)
      .execute();
    await record(context, 'grants.vote.published', vote.id, {
      [STATUS]: { before: vote.status, after: 'published' },
    });
    return show(tx, vote.id);
  }

  return {
    listVotes,
    createVote,
    getVote,
    updateVote,
    moveVote,
    listVoteCandidates,
    addVoteOption,
    orderVoteOptions,
    changeVoteOption,
    removeVoteOption,
    listVoters,
    addVoters,
    createVoteCodes,
    removeVoter,
    sendVoteLinks,
    countVote,
    confirmVote,
    publishVote,
  };
}
