// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The decision routes' handlers. A decision stays with its group and
// meeting, and is corrected or removed until that meeting's minutes are
// approved. Where votes are named, each voter is someone who sits, or sat,
// on the group, the counts are worked out from the names, and the names are
// replaced together. Audit events name the decision, its outcome, date and
// counts, never its wording or who voted which way.

import {
  governanceMessages,
  governanceRefusals,
  tally,
  type Decision,
  type DecisionInput,
  type DecisionList,
  type DecisionUpdate,
  type NamedVoteInput,
  type VoteChoice,
} from '../contracts/index.ts';
import { openBoard, readBoardRow } from './boards.ts';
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
    ]);

type DecisionRow = Awaited<
  ReturnType<ReturnType<typeof selectDecisions>['executeTakeFirstOrThrow']>
>;

interface VoteRow {
  readonly decision_id: string;
  readonly person_id: string;
  readonly choice: string;
}

/** The named votes of each decision, in the order they were written. */
async function votesOf(tx: Tx, decisionIds: readonly string[]): Promise<readonly VoteRow[]> {
  if (decisionIds.length === 0) return [];
  return governanceDb(tx)
    .selectFrom('governance.vote')
    .select(['decision_id', 'person_id', 'choice'])
    .where('decision_id', 'in', decisionIds)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
}

const toDecision = (
  row: DecisionRow,
  votes: readonly VoteRow[],
  people: ReadonlyMap<string, PersonLabel>,
): Decision => ({
  id: row.id,
  boardId: row.board_id,
  meetingId: row.meeting_id,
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

const sameVotes = (before: readonly VoteRow[], after: readonly NamedVoteInput[]) =>
  before.length === after.length &&
  after.every((vote) =>
    before.some((row) => row.person_id === vote.personId && row.choice === vote.choice),
  );

export function decisionHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);

  async function readDecision(tx: Tx, decisionId: string, lock = false): Promise<DecisionRow> {
    const query = selectDecisions(governanceDb(tx)).where('d.id', '=', decisionId);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  /** The decision, which the caller may change: its group is open and its meeting's minutes are not approved. */
  async function openDecision(tx: Tx, decisionId: string): Promise<DecisionRow> {
    const row = await readDecision(tx, decisionId, true);
    await openBoard(deps, tx, row.board_id);
    if (row.meeting_id !== null) {
      const meeting = await lockMeeting(tx, row.meeting_id, 'share');
      if (meeting !== undefined && meeting.minutes_approved_at !== null) {
        throw deps.refuse(409, governanceRefusals.approved);
      }
    }
    return row;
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
    return rows.map((row) => toDecision(row, votes, people));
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

  async function writeVotes(tx: Tx, decisionId: string, votes: readonly NamedVoteInput[]) {
    if (votes.length === 0) return;
    await governanceDb(tx)
      .insertInto('governance.vote')
      .values((eb) =>
        votes.map((vote) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          decision_id: decisionId,
          person_id: vote.personId,
          choice: vote.choice,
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

  /** For a replay of the record: the decision as it reads now. */
  const getDecision = async ({ tx, input }: Args<DecisionParams>): Promise<Decision> =>
    one(tx, await readDecision(tx, input.params.decisionId));

  async function createDecision({
    tx,
    context,
    input,
  }: Args<{ body: DecisionInput }>): Promise<Decision> {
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
    await writeVotes(tx, id, input.body.namedVotes);
    await context.audit.record({
      action: 'governance.decision_record.recorded',
      entityId: id,
      changes: changesBetween(
        'governance.decision_record',
        {},
        { board_id: boardId, meeting_id: meetingId, ...values },
        ['body'],
      ),
    });
    return one(tx, await readDecision(tx, id));
  }

  async function updateDecision({
    tx,
    context,
    input,
  }: Args<DecisionParams & { body: DecisionUpdate }>): Promise<Decision> {
    const { decisionId } = input.params;
    const found = await openDecision(tx, decisionId);
    const { namedVotes } = input.body;
    await checkVoters(tx, found.board_id, namedVotes);
    const values = written(input.body);
    const changes = changesBetween('governance.decision_record', { ...found }, values, ['body']);
    const revoted = !sameVotes(await votesOf(tx, [decisionId]), namedVotes);
    if (Object.keys(changes).length === 0 && !revoted) return one(tx, found);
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
      await writeVotes(tx, decisionId, namedVotes);
      // Named without its values: who voted which way is in the record, not the log.
      changes['governance.vote.choice'] = {};
    }
    await context.audit.record({
      action: 'governance.decision_record.corrected',
      entityId: decisionId,
      changes,
    });
    return one(tx, await readDecision(tx, decisionId));
  }

  async function removeDecision({ tx, context, input }: Args<DecisionParams>): Promise<undefined> {
    const { decisionId } = input.params;
    const found = await openDecision(tx, decisionId);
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
        'governance.decision_record.outcome': { before: found.outcome },
        'governance.decision_record.decided_on': { before: found.decided_on },
      },
    });
    return undefined;
  }

  return { listDecisions, getDecision, createDecision, updateDecision, removeDecision };
}
