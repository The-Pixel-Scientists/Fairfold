// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The decision routes' handlers. A decision stays with its group and
// meeting, and is corrected or removed until that meeting's minutes are
// approved. One recorded from a proposal keeps the wording and the votes the
// group gave it (ADR 0091), so only its outcome and date are corrected. Where votes are named, each voter is someone who sits, or sat,
// on the group, the counts are worked out from the names, and the names are
// replaced together. Audit events name the decision, its outcome, date and
// counts, never its wording or who voted which way.
//
// A decision may name the organisations it is about (migration 0219). Each
// named vote is then checked against the register of interests: an
// interest in one of those organisations that held on the decision's date,
// or when the member answered a proposal, is a conflict. Under the group's 'stop' rule such a member can only be
// recorded as taking no part; under 'warn' their vote stands once the
// person recording it confirms it. Either way the vote keeps the interest
// it was checked against.

import {
  decisionApproves,
  governanceMessages,
  governanceRefusals,
  tally,
  type Decision,
  type DecisionInput,
  type DecisionList,
  type DecisionsAbout,
  type DecisionUpdate,
  type NamedVoteInput,
  type VoteChoice,
} from '../contracts/index.ts';
import { openBoard, readBoardRow, type BoardRow } from './boards.ts';
import {
  changesBetween,
  fieldProblem,
  governanceDb,
  iso,
  type Args,
  type BoardParams,
  type GovernanceDb,
  type GovernanceDependencies,
  type PersonLabel,
  type Tx,
} from './context.ts';
import { lockMeeting } from './meetings.ts';
import { everSatOn } from './members.ts';
import { askedOn, reopenProposal } from './proposal-rows.ts';

export interface DecisionParams {
  readonly params: { readonly decisionId: string };
}

/** Decisions with their date as text, so no time zone touches it. */
const selectDecisions = (db: GovernanceDb) =>
  db
    .selectFrom('governance.decision_record as d')
    .select((eb) => [
      'd.id',
      'd.board_id',
      'd.meeting_id',
      'd.title',
      'd.body',
      'd.outcome',
      eb.cast<string>('d.decided_on', 'text').as('decided_on'),
      'd.votes_for',
      'd.votes_against',
      'd.votes_abstained',
      'd.created_at',
      'd.updated_at',
      eb
        .exists(
          eb
            .selectFrom('governance.proposal as p')
            .select('p.id')
            .whereRef('p.decision_id', '=', 'd.id'),
        )
        .as('proposed'),
    ]);

type DecisionRow = Awaited<
  ReturnType<ReturnType<typeof selectDecisions>['executeTakeFirstOrThrow']>
>;

interface VoteRow {
  readonly decision_id: string;
  readonly person_id: string;
  readonly choice: string;
  readonly conflict_interest_id: string | null;
}

interface SubjectRow {
  readonly decision_id: string;
  readonly organisation_id: string;
}

/** The organisations each decision is about, in the order they were written. */
async function subjectsOf(tx: Tx, decisionIds: readonly string[]): Promise<readonly SubjectRow[]> {
  if (decisionIds.length === 0) return [];
  return governanceDb(tx)
    .selectFrom('governance.decision_subject')
    .select(['decision_id', 'organisation_id'])
    .where('decision_id', 'in', decisionIds)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
}

/**
 * For each person, the first interest they had declared in one of the
 * organisations that held on the date: declared by then and not ended before it.
 */
export async function conflictsOn(
  tx: Tx,
  personIds: readonly string[],
  organisationIds: readonly string[],
  on: string,
): Promise<ReadonlyMap<string, string>> {
  if (personIds.length === 0 || organisationIds.length === 0) return new Map();
  const rows = await governanceDb(tx)
    .selectFrom('governance.declared_interest')
    .select(['id', 'person_id'])
    .where('person_id', 'in', [...new Set(personIds)])
    .where('organisation_id', 'in', [...new Set(organisationIds)])
    .where('declared_on', '<=', on)
    .where((eb) => eb.or([eb('ended_on', 'is', null), eb('ended_on', '>=', on)]))
    .orderBy('declared_on')
    .orderBy('id')
    .execute();
  const found = new Map<string, string>();
  for (const row of rows) if (!found.has(row.person_id)) found.set(row.person_id, row.id);
  return found;
}

/** The named votes of each decision, in the order they were written. */
async function votesOf(tx: Tx, decisionIds: readonly string[]): Promise<readonly VoteRow[]> {
  if (decisionIds.length === 0) return [];
  return governanceDb(tx)
    .selectFrom('governance.vote')
    .select(['decision_id', 'person_id', 'choice', 'conflict_interest_id'])
    .where('decision_id', 'in', decisionIds)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
}

const toDecision = (
  row: DecisionRow,
  votes: readonly VoteRow[],
  people: ReadonlyMap<string, PersonLabel>,
  subjects: readonly SubjectRow[],
  organisations: ReadonlyMap<string, string>,
): Decision => ({
  id: row.id,
  boardId: row.board_id,
  meetingId: row.meeting_id,
  proposed: Boolean(row.proposed),
  title: row.title,
  text: row.body,
  outcome: row.outcome,
  decidedOn: row.decided_on,
  votes:
    row.votes_for === null || row.votes_against === null || row.votes_abstained === null
      ? null
      : { for: row.votes_for, against: row.votes_against, abstained: row.votes_abstained },
  namedVotes: votes
    .filter((vote) => vote.decision_id === row.id)
    .map((vote) => ({
      personId: vote.person_id,
      personName: people.get(vote.person_id)?.name ?? null,
      choice: vote.choice as VoteChoice,
      declaredInterest: vote.conflict_interest_id !== null,
    })),
  subjects: subjects
    .filter((subject) => subject.decision_id === row.id)
    .map((subject) => ({
      id: subject.organisation_id,
      name: organisations.get(subject.organisation_id) ?? null,
    })),
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

/** The columns as written. Named votes, where given, set the counts. */
const written = ({ title, text, outcome, decidedOn, votes, namedVotes }: DecisionUpdate) => {
  const counts = namedVotes.length === 0 ? votes : tally(namedVotes);
  return {
    title,
    body: text,
    outcome,
    decided_on: decidedOn,
    votes_for: counts?.for ?? null,
    votes_against: counts?.against ?? null,
    votes_abstained: counts?.abstained ?? null,
  };
};

const sameVotes = (
  before: readonly VoteRow[],
  after: readonly NamedVoteInput[],
  conflicts: ReadonlyMap<string, string>,
) =>
  before.length === after.length &&
  after.every((vote) =>
    before.some(
      (row) =>
        row.person_id === vote.personId &&
        row.choice === vote.choice &&
        row.conflict_interest_id === (conflicts.get(vote.personId) ?? null),
    ),
  );

const sameSubjects = (before: readonly SubjectRow[], after: readonly string[]) =>
  before.length === after.length &&
  after.every((id) => before.some((row) => row.organisation_id === id));

/**
 * Who voted which way, and the organisations a decision was about, as they
 * stood before a change: a line for each, by id. Somebody erased since is
 * named by nothing here, as in the record's own votes.
 */
const votesBefore = (votes: readonly VoteRow[]) => ({
  'governance.vote.choice': votes.map((vote) => `${vote.person_id} ${vote.choice}`).join('\n'),
});
const subjectsBefore = (subjects: readonly SubjectRow[]) => ({
  'governance.decision_subject.organisation_id': subjects
    .map((subject) => subject.organisation_id)
    .join('\n'),
});

/** Each organisation is on the shared record. */
export async function checkSubjects(
  deps: GovernanceDependencies,
  tx: Tx,
  subjectIds: readonly string[],
): Promise<void> {
  if (subjectIds.length === 0) return;
  const known = await deps.organisations(tx, subjectIds);
  if (!subjectIds.every((id) => known.has(id))) {
    throw fieldProblem(deps)('subjectIds', governanceMessages.subjects);
  }
}

export function decisionHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);

  async function readDecision(tx: Tx, decisionId: string, lock = false): Promise<DecisionRow> {
    const query = selectDecisions(governanceDb(tx)).where('d.id', '=', decisionId);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  /** The decision, which the caller may change: its group is open and its meeting's minutes are not approved. */
  async function openDecision(
    tx: Tx,
    decisionId: string,
  ): Promise<{ row: DecisionRow; board: BoardRow }> {
    const row = await readDecision(tx, decisionId, true);
    const board = await openBoard(deps, tx, row.board_id);
    if (row.meeting_id !== null) {
      const meeting = await lockMeeting(tx, row.meeting_id, 'share');
      if (meeting !== undefined && meeting.minutes_approved_at !== null) {
        throw deps.refuse(409, governanceRefusals.approved);
      }
    }
    return { row, board };
  }

  /** The decisions with their named votes and the voters' names. */
  async function withVotes(tx: Tx, rows: readonly DecisionRow[]): Promise<Decision[]> {
    const votes = await votesOf(
      tx,
      rows.map((row) => row.id),
    );
    const people = await deps.people(
      tx,
      votes.map((vote) => vote.person_id),
    );
    const subjects = await subjectsOf(
      tx,
      rows.map((row) => row.id),
    );
    const organisations = await deps.organisations(
      tx,
      subjects.map((subject) => subject.organisation_id),
    );
    return rows.map((row) => toDecision(row, votes, people, subjects, organisations));
  }

  const one = async (tx: Tx, row: DecisionRow): Promise<Decision> => {
    const [decision] = await withVotes(tx, [row]);
    if (decision === undefined) throw deps.notFound();
    return decision;
  };

  /** Each named voter sits, or sat, on the group. */
  async function checkVoters(tx: Tx, boardId: string, votes: readonly NamedVoteInput[]) {
    if (votes.length === 0) return;
    const seated = await everSatOn(tx, boardId);
    if (!votes.every(({ personId }) => seated.has(personId))) {
      throw field('namedVotes', governanceMessages.namedVotes);
    }
  }

  /**
   * The interest each named voter is checked against, refused where the
   * group's rule stops them voting, or warns and nobody confirmed. One a
   * member had when they answered a proposal is `held`: it stays with their
   * vote, whatever the decision's date.
   */
  async function checkConflicts(
    tx: Tx,
    board: BoardRow,
    { namedVotes, subjectIds, decidedOn, conflictsConfirmed }: DecisionUpdate,
    held: ReadonlyMap<string, string> = new Map(),
  ): Promise<ReadonlyMap<string, string>> {
    const conflicts = new Map([
      ...(await conflictsOn(
        tx,
        namedVotes.map(({ personId }) => personId),
        subjectIds,
        decidedOn,
      )),
      ...held,
    ]);
    const voting = namedVotes.filter(
      (vote) => vote.choice !== 'recused' && conflicts.has(vote.personId),
    );
    if (voting.length > 0) {
      if (board.conflict_rule === 'stop') {
        throw field('namedVotes', governanceMessages.conflictStop);
      }
      if (!conflictsConfirmed) throw field('conflictsConfirmed', governanceMessages.conflictWarn);
    }
    return conflicts;
  }

  async function writeSubjects(tx: Tx, decisionId: string, subjectIds: readonly string[]) {
    if (subjectIds.length === 0) return;
    await governanceDb(tx)
      .insertInto('governance.decision_subject')
      .values((eb) =>
        subjectIds.map((organisationId) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          decision_id: decisionId,
          organisation_id: organisationId,
        })),
      )
      .execute();
  }

  async function writeVotes(
    tx: Tx,
    decisionId: string,
    votes: readonly NamedVoteInput[],
    conflicts: ReadonlyMap<string, string>,
  ) {
    if (votes.length === 0) return;
    await governanceDb(tx)
      .insertInto('governance.vote')
      .values((eb) =>
        votes.map((vote) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          decision_id: decisionId,
          person_id: vote.personId,
          choice: vote.choice,
          conflict_interest_id: conflicts.get(vote.personId) ?? null,
        })),
      )
      .execute();
  }

  async function listDecisions({ tx, input }: Args<BoardParams>): Promise<DecisionList> {
    const { boardId } = input.params;
    if ((await readBoardRow(tx, boardId)) === undefined) throw deps.notFound();
    const rows = await selectDecisions(governanceDb(tx))
      .where('d.board_id', '=', boardId)
      .orderBy('d.decided_on', 'desc')
      .orderBy('d.created_at', 'desc')
      .orderBy('d.id', 'desc')
      .execute();
    return { decisions: await withVotes(tx, rows) };
  }

  /** Every decision about an organisation, in any group the funder keeps, with the group's name. */
  async function listDecisionsAbout({
    tx,
    input,
  }: Args<{ query: { organisation: string } }>): Promise<DecisionsAbout> {
    const db = governanceDb(tx);
    const rows = await selectDecisions(db)
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom('governance.decision_subject as s')
            .select('s.id')
            .whereRef('s.decision_id', '=', 'd.id')
            .where('s.organisation_id', '=', input.query.organisation),
        ),
      )
      .orderBy('d.decided_on', 'desc')
      .orderBy('d.created_at', 'desc')
      .orderBy('d.id', 'desc')
      .execute();
    const boardIds = [...new Set(rows.map((row) => row.board_id))];
    const boards =
      boardIds.length === 0
        ? []
        : await db
            .selectFrom('governance.board')
            .select(['id', 'name'])
            .where('id', 'in', boardIds)
            .execute();
    const names = new Map(boards.map((board) => [board.id, board.name]));
    const decisions = await withVotes(tx, rows);
    return {
      decisions: decisions.map((decision) => ({
        ...decision,
        boardName: names.get(decision.boardId) ?? '',
      })),
    };
  }

  /** For a replay of the record: the decision as it reads now. */
  const getDecision = async ({ tx, input }: Args<DecisionParams>): Promise<Decision> =>
    one(tx, await readDecision(tx, input.params.decisionId));

  async function createDecision(
    { tx, context, input }: Args<{ body: DecisionInput }>,
    held?: ReadonlyMap<string, string>,
  ): Promise<Decision> {
    const actor = context.membership.id;
    const { boardId, meetingId } = input.body;
    const board = await readBoardRow(tx, boardId, 'share');
    if (board === undefined || board.archived_at !== null) {
      throw field('boardId', governanceMessages.board);
    }
    if (meetingId !== null) {
      const meeting = await lockMeeting(tx, meetingId, 'share');
      if (
        meeting === undefined ||
        meeting.board_id !== boardId ||
        meeting.minutes_approved_at !== null
      ) {
        throw field('meetingId', governanceMessages.meeting);
      }
    }
    await checkVoters(tx, boardId, input.body.namedVotes);
    await checkSubjects(deps, tx, input.body.subjectIds);
    const conflicts = await checkConflicts(tx, board, input.body, held);
    const values = written(input.body);
    const { id } = await governanceDb(tx)
      .insertInto('governance.decision_record')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        board_id: boardId,
        meeting_id: meetingId,
        ...values,
        created_by: actor,
        updated_by: actor,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await writeSubjects(tx, id, input.body.subjectIds);
    await writeVotes(tx, id, input.body.namedVotes, conflicts);
    const changes = changesBetween(
      'governance.decision_record',
      {},
      { board_id: boardId, meeting_id: meetingId, ...values },
      ['body'],
    );
    if (input.body.subjectIds.length > 0)
      changes['governance.decision_subject.organisation_id'] = {};
    // Named without its values: that a vote was checked against an interest, not whose.
    if (conflicts.size > 0) changes['governance.vote.conflict_interest_id'] = {};
    await context.audit.record({
      action: 'governance.decision_record.recorded',
      entityId: id,
      changes,
    });
    return one(tx, await readDecision(tx, id));
  }

  /** The outcome and date alone: what the group was asked, and how each member answered, stay. */
  async function correctProposed(
    { tx, context }: Args<unknown>,
    found: DecisionRow,
    asked: DecisionUpdate,
  ): Promise<Decision> {
    const values = written(asked);
    const votes = await votesOf(tx, [found.id]);
    const kept =
      values.title === found.title &&
      values.body === found.body &&
      values.votes_for === found.votes_for &&
      values.votes_against === found.votes_against &&
      values.votes_abstained === found.votes_abstained &&
      sameVotes(
        votes,
        asked.namedVotes,
        new Map(
          votes.flatMap(({ person_id: personId, conflict_interest_id: interestId }) =>
            interestId === null ? [] : [[personId, interestId]],
          ),
        ),
      ) &&
      sameSubjects(await subjectsOf(tx, [found.id]), asked.subjectIds);
    if (!kept) throw deps.refuse(409, governanceRefusals.decisionProposed);
    const { outcome, decided_on } = values;
    if (
      decided_on !== found.decided_on &&
      decided_on < ((await askedOn(tx, 'decision_id', found.id)) ?? '')
    ) {
      throw field('decidedOn', governanceMessages.decidedBeforeAsked);
    }
    const changes = changesBetween(
      'governance.decision_record',
      { ...found },
      { outcome, decided_on },
    );
    if (Object.keys(changes).length === 0) return one(tx, found);
    await governanceDb(tx)
      .updateTable('governance.decision_record')
      .set({ outcome, decided_on, updated_by: context.membership.id })
      .where('id', '=', found.id)
      .execute();
    await context.audit.record({
      action: 'governance.decision_record.corrected',
      entityId: found.id,
      changes,
    });
    return one(tx, await readDecision(tx, found.id));
  }

  async function updateDecision({
    tx,
    context,
    input,
  }: Args<DecisionParams & { body: DecisionUpdate }>): Promise<Decision> {
    const { decisionId } = input.params;
    const { row: found, board } = await openDecision(tx, decisionId);
    if (found.proposed) return correctProposed({ tx, context, input }, found, input.body);
    const { namedVotes, subjectIds } = input.body;
    await checkVoters(tx, found.board_id, namedVotes);
    await checkSubjects(deps, tx, subjectIds);
    const conflicts = await checkConflicts(tx, board, input.body);
    const values = written(input.body);
    const changes = changesBetween('governance.decision_record', { ...found }, values, ['body']);
    const votes = await votesOf(tx, [decisionId]);
    const subjects = await subjectsOf(tx, [decisionId]);
    const revoted = !sameVotes(votes, namedVotes, conflicts);
    const resubjected = !sameSubjects(subjects, subjectIds);
    if (Object.keys(changes).length === 0 && !revoted && !resubjected) return one(tx, found);
    await governanceDb(tx)
      .updateTable('governance.decision_record')
      .set({ ...values, updated_by: context.membership.id })
      .where('id', '=', decisionId)
      .execute();
    if (revoted) {
      await governanceDb(tx)
        .deleteFrom('governance.vote')
        .where('decision_id', '=', decisionId)
        .execute();
      await writeVotes(tx, decisionId, namedVotes, conflicts);
      // Named without its values: who voted which way is not for the log. It is kept beside it.
      changes['governance.vote.choice'] = {};
      if (conflicts.size > 0) changes['governance.vote.conflict_interest_id'] = {};
    }
    if (resubjected) {
      await governanceDb(tx)
        .deleteFrom('governance.decision_subject')
        .where('decision_id', '=', decisionId)
        .execute();
      await writeSubjects(tx, decisionId, subjectIds);
      changes['governance.decision_subject.organisation_id'] = {};
    }
    await context.audit.record({
      action: 'governance.decision_record.corrected',
      entityId: decisionId,
      changes,
      earlier: {
        ...(changes['governance.decision_record.body'] !== undefined && {
          'governance.decision_record.body': found.body,
        }),
        ...(revoted && votesBefore(votes)),
        ...(resubjected && subjectsBefore(subjects)),
      },
    });
    return one(tx, await readDecision(tx, decisionId));
  }

  async function removeDecision({ tx, context, input }: Args<DecisionParams>): Promise<undefined> {
    const { decisionId } = input.params;
    const { row: found } = await openDecision(tx, decisionId);
    const votes = await votesOf(tx, [decisionId]);
    const subjects = await subjectsOf(tx, [decisionId]);
    await reopenProposal(tx, context, decisionId);
    await governanceDb(tx)
      .deleteFrom('governance.decision_record')
      .where('id', '=', decisionId)
      .execute();
    await context.audit.record({
      action: 'governance.decision_record.removed',
      entityId: decisionId,
      changes: {
        'governance.decision_record.board_id': { before: found.board_id },
        'governance.decision_record.meeting_id': { before: found.meeting_id },
        'governance.decision_record.title': { before: found.title },
        'governance.decision_record.outcome': { before: found.outcome },
        'governance.decision_record.decided_on': { before: found.decided_on },
      },
      // Written after the row has gone, so what it said stays as long as the event does.
      earlier: {
        'governance.decision_record.body': found.body,
        ...votesBefore(votes),
        ...subjectsBefore(subjects),
      },
    });
    return undefined;
  }

  return {
    listDecisions,
    listDecisionsAbout,
    getDecision,
    createDecision,
    updateDecision,
    removeDecision,
  };
}

/** A decision as another module names it: its title, outcome, date and group. */
export interface DecisionLabel {
  readonly id: string;
  readonly title: string;
  readonly outcome: string;
  readonly decidedOn: string;
  readonly board: string;
  readonly boardId: string;
  /** Whether it approves what it is about: a refusal, a deferral or a lost vote does not. */
  readonly approves: boolean;
  /** The organisations it names as its subject; empty when it names none. */
  readonly organisationIds: readonly string[];
}

/**
 * Decisions as other modules pick and show them (#208): the named ones, or
 * with none named the most recent, newest first, for a picker.
 */
export async function decisionLabels(
  tx: Tx,
  ids?: readonly string[],
  limit = 200,
): Promise<readonly DecisionLabel[]> {
  if (ids?.length === 0) return [];
  let query = governanceDb(tx)
    .selectFrom('governance.decision_record as d')
    .innerJoin('governance.board as b', 'b.id', 'd.board_id')
    .select((eb) => [
      'd.id',
      'd.title',
      'd.outcome',
      eb.cast<string>('d.decided_on', 'text').as('decided_on'),
      'b.name as board',
      'b.id as board_id',
      'd.votes_for',
      'd.votes_against',
    ])
    .orderBy('d.decided_on', 'desc')
    .orderBy('d.id');
  query = ids === undefined ? query.limit(limit) : query.where('d.id', 'in', [...ids]);
  const rows = await query.execute();
  if (rows.length === 0) return [];
  const about = await governanceDb(tx)
    .selectFrom('governance.decision_subject')
    .select(['decision_id', 'organisation_id'])
    .where(
      'decision_id',
      'in',
      rows.map((row) => row.id),
    )
    .execute();
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    outcome: row.outcome,
    decidedOn: row.decided_on,
    board: row.board,
    boardId: row.board_id,
    approves: decisionApproves(
      row.outcome,
      row.votes_for === null || row.votes_against === null
        ? null
        : { for: row.votes_for, against: row.votes_against },
    ),
    organisationIds: about
      .filter((subject) => subject.decision_id === row.id)
      .map((subject) => subject.organisation_id),
  }));
}
