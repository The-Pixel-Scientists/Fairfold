// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The decision routes' handlers. A decision stays with its group and
// meeting, and is corrected or removed until that meeting's minutes are
// approved. Audit events name the decision, its outcome, date and votes,
// never its wording.

import {
  governanceMessages,
  governanceRefusals,
  type Decision,
  type DecisionInput,
  type DecisionList,
  type DecisionUpdate,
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
  type Tx,
} from './context.ts';
import { lockMeeting } from './meetings.ts';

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

const toDecision = (row: DecisionRow): Decision => ({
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
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

const written = ({ title, text, outcome, decidedOn, votes }: DecisionUpdate) => ({
  title,
  body: text,
  outcome,
  decided_on: decidedOn,
  votes_for: votes?.for ?? null,
  votes_against: votes?.against ?? null,
  votes_abstained: votes?.abstained ?? null,
});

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

  async function listDecisions({ tx, input }: Args<BoardParams>): Promise<DecisionList> {
    const { boardId } = input.params;
    if ((await readBoardRow(tx, boardId)) === undefined) throw deps.notFound();
    const rows = await selectDecisions(governanceDb(tx))
      .where('d.board_id', '=', boardId)
      .orderBy('d.decided_on', 'desc')
      .orderBy('d.created_at', 'desc')
      .orderBy('d.id', 'desc')
      .execute();
    return { decisions: rows.map(toDecision) };
  }

  /** For a replay of the record: the decision as it reads now. */
  const getDecision = async ({ tx, input }: Args<DecisionParams>): Promise<Decision> =>
    toDecision(await readDecision(tx, input.params.decisionId));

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
    return toDecision(await readDecision(tx, id));
  }

  async function updateDecision({
    tx,
    context,
    input,
  }: Args<DecisionParams & { body: DecisionUpdate }>): Promise<Decision> {
    const { decisionId } = input.params;
    const found = await openDecision(tx, decisionId);
    const values = written(input.body);
    const changes = changesBetween('governance.decision_record', { ...found }, values, ['body']);
    if (Object.keys(changes).length === 0) return toDecision(found);
    await governanceDb(tx)
      .updateTable('governance.decision_record')
      .set({ ...values, updated_by: context.membership.id })
      .where('id', '=', decisionId)
      .execute();
    await context.audit.record({
      action: 'governance.decision_record.corrected',
      entityId: decisionId,
      changes,
    });
    return toDecision(await readDecision(tx, decisionId));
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
