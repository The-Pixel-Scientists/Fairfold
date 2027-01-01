// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An award's own steps under the delegated authority (#334, authority.ts):
// asking again for approval, after a rejection, a withdrawal or a change of
// rules, and naming the board's decision that approves an award a board
// decides. Both are for an unreleased award only, and both are audited.

import { funderFormats } from '@pixel-scientists/db';
import { formatMoney, wallClock } from '@pixel-scientists/domain/platform';

import type {
  AwardAuthority,
  BoardDecisionChoice,
  BoardDecisionLink,
  NamedBoardDecision,
} from '../../contracts/index.ts';
import { asBoardChoice } from '../programme/case.ts';
import {
  askApproval,
  boardDecisionProblem,
  boardDecisionsOf,
  describeStanding,
  heldBackWords,
  needsRequest,
  requestStatuses,
  type AwardRow,
} from './authority.ts';
import type { DecisionArgs, DecisionDependencies } from './context.ts';
import { money, readDecision } from './read.ts';
import { decisionsDb } from './tables.ts';

const refusals = {
  notAward:
    'Only an award that has not been released goes through the delegated authority. Record an award for this submission first.',
  ungoverned:
    'Your delegated authority has no rule for awards, so this award needs no approval. It can be released as it is.',
  board:
    'A board decides awards of this size, so there is no approval to ask for. Name the board’s decision on the award instead.',
  own: 'The person who recorded this award holds the authority for it alone, so it needs no approval.',
  waiting: 'This award is already waiting for approval.',
  approved: 'This award is already approved.',
  notRecorder: 'Only the person who recorded this award can ask again for its approval.',
  notBoard:
    'A board does not decide awards of this size, so the award names no board decision. Ask for approval instead.',
  notApproved:
    'That decision did not approve anything: it was refused, put off or lost its vote. Choose the one that approved this award.',
  aboutOthers:
    'That decision is about another organisation. Choose the one that approved this award, or correct in Governance whom the decision is about.',
  gone: 'That decision is no longer in Governance. Choose another.',
} as const;

type One = { params: { submissionId: string } };

/** What says when an application came in. One that is not a draft has been submitted. */
type CameInTables = {
  'grants.application': { id: string; round_id: string; submitted_at: Date };
  'grants.round': { id: string; timezone: string };
};

export function awardAuthorityHandlers(deps: DecisionDependencies) {
  /** The submission's unreleased award, locked, or a refusal. */
  async function awardOf(tx: DecisionArgs<unknown>['tx'], submissionId: string) {
    const db = decisionsDb(tx);
    const application = await db
      .selectFrom('grants.application')
      .select(['id', 'organisation_id'])
      .where('id', '=', submissionId)
      .where('status', '<>', 'draft')
      .executeTakeFirst();
    if (application === undefined) throw deps.notFound();
    const row = await db
      .selectFrom('grants.decision')
      .select([
        'id',
        'outcome',
        'amount_minor',
        'currency',
        'recorded_by',
        'released_at',
        'approval_request_id',
        'board_decision_id',
      ])
      .where('application_id', '=', submissionId)
      .forUpdate()
      .executeTakeFirst();
    if (
      row === undefined ||
      row.outcome !== 'accepted' ||
      row.released_at !== null ||
      row.amount_minor === null
    ) {
      throw deps.refuse(409, refusals.notAward);
    }
    const award: AwardRow & { id: string } = {
      ...row,
      amount_minor: row.amount_minor,
      organisation_id: application.organisation_id,
    };
    return award;
  }

  const answerFor = (context: DecisionArgs<unknown>['context'], award: AwardRow) =>
    context.workflow.authority({
      action: 'award',
      amountMinor: Number(award.amount_minor),
      ...(award.currency === null ? {} : { currency: award.currency }),
    });

  async function standing(
    { tx, context }: Pick<DecisionArgs<unknown>, 'tx' | 'context'>,
    award: AwardRow,
  ): Promise<AwardAuthority> {
    const requests = await requestStatuses(tx, [award.approval_request_id]);
    const described = await describeStanding(
      context.workflow,
      await answerFor(context, award),
      award,
      award.approval_request_id === null ? undefined : requests.get(award.approval_request_id),
      await boardDecisionsOf(deps, tx, [award.board_decision_id]),
    );
    if (described === null) throw deps.refuse(409, refusals.ungoverned);
    return described;
  }

  async function askAwardApproval({
    tx,
    context,
    input,
  }: DecisionArgs<One>): Promise<AwardAuthority> {
    const award = await awardOf(tx, input.params.submissionId);
    const answer = await answerFor(context, award);
    const amount = formatMoney(money(award.amount_minor, award.currency), await funderFormats(tx));
    if (answer === null) throw deps.refuse(409, refusals.ungoverned);
    if (answer === 'none') throw deps.refuse(409, heldBackWords('nobody', amount));
    if (answer.approvers === null) throw deps.refuse(409, refusals.board);
    const requests = await requestStatuses(tx, [award.approval_request_id]);
    const status =
      award.approval_request_id === null
        ? undefined
        : requests.get(award.approval_request_id)?.status;
    if (status === 'pending') throw deps.refuse(409, refusals.waiting);
    if (status === 'approved') throw deps.refuse(409, refusals.approved);
    if (!(await needsRequest(context.workflow, answer, award.recorded_by))) {
      throw deps.refuse(409, refusals.own);
    }
    // Whoever recorded the award asks, so they never decide their own award.
    if (award.recorded_by !== context.membership.id) throw deps.refuse(409, refusals.notRecorder);
    const requestId = await askApproval(context.workflow, award);
    await decisionsDb(tx)
      .updateTable('grants.decision')
      .set({ approval_request_id: requestId, updated_by: context.membership.id })
      .where('id', '=', award.id)
      .execute();
    await context.audit.record({
      action: 'grants.decision.approval_asked',
      entityId: award.id,
      changes: {
        'grants.decision.approval_request_id': {
          before: award.approval_request_id,
          after: requestId,
        },
      },
    });
    return standing({ tx, context }, { ...award, approval_request_id: requestId });
  }

  /** The day the application came in, on the calendar of its round's time zone. */
  async function cameIn(tx: DecisionArgs<unknown>['tx'], submissionId: string): Promise<string> {
    const row = await tx
      .$extendTables<CameInTables>()
      .selectFrom('grants.application as a')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .select(['a.submitted_at', 'r.timezone'])
      .where('a.id', '=', submissionId)
      .executeTakeFirstOrThrow();
    return wallClock(row.submitted_at, row.timezone).slice(0, 10);
  }

  async function listAwardBoardDecisions({
    tx,
    context,
    input,
  }: DecisionArgs<One>): Promise<{ cameInOn: string; boardDecisions: BoardDecisionChoice[] }> {
    const award = await awardOf(tx, input.params.submissionId);
    const cameInOn = await cameIn(tx, input.params.submissionId);
    const answer = await answerFor(context, award);
    if (answer === null || answer === 'none' || answer.approvers !== null) {
      return { cameInOn, boardDecisions: [] };
    }
    const boards = new Set(answer.boards);
    const choices = (await deps.boardDecisions.choices(tx))
      .filter(
        (choice) =>
          boards.has(choice.boardId) &&
          boardDecisionProblem(choice, award.organisation_id) === null,
      )
      .map(asBoardChoice);
    // A decision made before the application came in is seldom the one that
    // approved it (#734), so those made since come first. The earlier ones
    // stay: an application may be entered after the board met.
    const since = (choice: BoardDecisionChoice) => choice.decidedOn >= cameInOn;
    return {
      cameInOn,
      boardDecisions: [...choices.filter(since), ...choices.filter((choice) => !since(choice))],
    };
  }

  async function linkAwardBoardDecision({
    tx,
    context,
    input,
  }: DecisionArgs<One & { body: BoardDecisionLink }>): Promise<NamedBoardDecision> {
    const award = await awardOf(tx, input.params.submissionId);
    const { boardDecisionId } = input.body;
    if (boardDecisionId !== null) {
      const answer = await answerFor(context, award);
      if (answer === null || answer === 'none' || answer.approvers !== null) {
        throw deps.refuse(409, refusals.notBoard);
      }
      const [found] = await deps.boardDecisions.byIds(tx, [boardDecisionId]);
      if (found === undefined)
        throw deps.refuse(409, refusals.gone, [
          { field: 'body.boardDecisionId', message: refusals.gone },
        ]);
      if (!answer.boards.includes(found.boardId)) {
        const { boards } = await context.workflow.describeAuthority(answer);
        const message = `That is a decision of the ${found.board}. Awards of this size are for ${boards.join(' or ')}: choose one of their decisions.`;
        throw deps.refuse(409, message, [{ field: 'body.boardDecisionId', message }]);
      }
      const problem = boardDecisionProblem(found, award.organisation_id);
      if (problem !== null) {
        const message = problem === 'not_approved' ? refusals.notApproved : refusals.aboutOthers;
        throw deps.refuse(409, message, [{ field: 'body.boardDecisionId', message }]);
      }
    }
    if (award.board_decision_id !== boardDecisionId) {
      await decisionsDb(tx)
        .updateTable('grants.decision')
        .set({ board_decision_id: boardDecisionId, updated_by: context.membership.id })
        .where('id', '=', award.id)
        .execute();
      await context.audit.record({
        action: 'grants.decision.board_decision_named',
        entityId: award.id,
        changes: {
          'grants.decision.board_decision_id': {
            before: award.board_decision_id,
            after: boardDecisionId,
          },
        },
      });
    }
    return {
      ...(await standing({ tx, context }, { ...award, board_decision_id: boardDecisionId })),
      updatedAt: (await readDecision(tx, input.params.submissionId)).updatedAt,
    };
  }

  return { askAwardApproval, listAwardBoardDecisions, linkAwardBoardDecision };
}
