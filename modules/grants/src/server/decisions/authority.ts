// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An award under the organisation's delegated authority (#334, ADR 0053,
// migration 0386). Governance's `award` rules say who may approve an amount,
// in the base currency; the platform answers for them, so Grants never
// reads Governance's tables. What the answer means for one award:
//
// - No rule governs awards: nothing changes, as before.
// - A role or team holds it, one person is enough, and whoever recorded the
//   award holds it: the recording is the approval.
// - A role or team holds it otherwise: the award asks for approval, and only
//   the holders decide the request, as many as the rule asks, never the
//   person who asked.
// - Only boards hold it: the award names one of their decisions, recorded
//   in Governance.
// - Rules for awards, none in force covering the amount: no one may approve
//   it, so it is not released.
//
// The answer is asked again on release, so authority that has lapsed since
// the award was recorded stops it then.

import type { RequestAuthority } from '@pixel-scientists/domain/workflow';

import {
  AWARD_STEP,
  AWARD_WORKFLOW,
  type AwardAuthority,
  type BoardDecisionChoice,
} from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import type { AwardWorkflow, DecisionDependencies } from './context.ts';

/** An unreleased award as the authority checks read it. */
export interface AwardRow {
  readonly amount_minor: string;
  readonly currency: string | null;
  readonly recorded_by: string;
  readonly approval_request_id: string | null;
  readonly board_decision_id: string | null;
}

export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

type Answer = RequestAuthority | null | 'none';

/**
 * Asks the platform once for each amount and currency, so a round's awards
 * of the same size share one answer.
 */
export function authorityAsker(workflow: AwardWorkflow) {
  const answers = new Map<string, Promise<Answer>>();
  return (amountMinor: number, currency: string | null): Promise<Answer> => {
    const key = `${currency ?? ''}:${amountMinor}`;
    let answer = answers.get(key);
    if (answer === undefined) {
      answer = workflow.authority({
        action: 'award',
        amountMinor,
        ...(currency === null ? {} : { currency }),
      });
      answers.set(key, answer);
    }
    return answer;
  };
}

export type AskAuthority = ReturnType<typeof authorityAsker>;

/** Where each request stands, by id. */
export async function requestStatuses(
  tx: Tx,
  ids: readonly (string | null)[],
): Promise<ReadonlyMap<string, { status: RequestStatus; requestedBy: string }>> {
  const named = ids.filter((id): id is string => id !== null);
  if (named.length === 0) return new Map();
  const rows = await tx
    .$extendTables<{
      'app.approval_request': { id: string; status: RequestStatus; requested_by: string };
    }>()
    .selectFrom('app.approval_request')
    .select(['id', 'status', 'requested_by'])
    .where('id', 'in', named)
    .execute();
  return new Map(
    rows.map((row) => [row.id, { status: row.status, requestedBy: row.requested_by }]),
  );
}

/** Whether a role or team holds the authority, and whether one person is enough for it. */
const isStaff = (answer: RequestAuthority) => answer.approvers !== null;

/** Whether the authority needs a request, for an award its recorder made. */
export async function needsRequest(
  workflow: AwardWorkflow,
  answer: Answer,
  recordedBy: string,
): Promise<boolean> {
  if (answer === null || answer === 'none' || !isStaff(answer)) return false;
  return !(answer.approvers === 1 && (await workflow.holds(recordedBy, answer)));
}

/** Asks for approval of an award under the authority, and names the request on the decision. */
export async function askApproval(
  workflow: AwardWorkflow,
  row: Pick<AwardRow, 'amount_minor' | 'currency'>,
): Promise<string> {
  return workflow.request({
    definitionKey: AWARD_WORKFLOW,
    stepId: AWARD_STEP,
    governed: {
      action: 'award',
      amountMinor: Number(row.amount_minor),
      ...(row.currency === null ? {} : { currency: row.currency }),
    },
  });
}

/** What an award's standing is: its state, and whether it may be released. */
export async function standingOf(
  workflow: AwardWorkflow,
  answer: Answer,
  row: AwardRow,
  request: { status: RequestStatus } | undefined,
  boardOf: (decisionId: string) => string | undefined,
): Promise<Pick<AwardAuthority, 'state' | 'ready'> | null> {
  if (answer === null) return null;
  if (answer === 'none') return { state: 'nobody', ready: false };
  if (!isStaff(answer)) {
    const board = row.board_decision_id === null ? undefined : boardOf(row.board_decision_id);
    return board !== undefined && answer.boards.includes(board)
      ? { state: 'board_linked', ready: true }
      : { state: 'board', ready: false };
  }
  if (row.approval_request_id !== null && request !== undefined) {
    switch (request.status) {
      case 'approved':
        return { state: 'approved', ready: true };
      case 'pending':
        return { state: 'waiting', ready: false };
      default:
        if (!(await needsRequest(workflow, answer, row.recorded_by))) {
          return { state: 'own', ready: true };
        }
        return { state: request.status, ready: false };
    }
  }
  return (await needsRequest(workflow, answer, row.recorded_by))
    ? { state: 'not_asked', ready: false }
    : { state: 'own', ready: true };
}

/** The decisions an award names, as Governance has them, with their boards. */
export async function boardDecisionsOf(
  deps: Pick<DecisionDependencies, 'boardDecisions'>,
  tx: Tx,
  ids: readonly (string | null)[],
): Promise<ReadonlyMap<string, BoardDecisionChoice>> {
  const named = [...new Set(ids.filter((id): id is string => id !== null))];
  if (named.length === 0) return new Map();
  const found = await deps.boardDecisions.byIds(tx, named);
  return new Map(found.map((decision) => [decision.id, decision]));
}

/** An award's standing as the decisions page shows it. */
export async function describeStanding(
  workflow: AwardWorkflow,
  answer: Answer,
  row: AwardRow,
  request: { status: RequestStatus } | undefined,
  boardDecisions: ReadonlyMap<string, BoardDecisionChoice>,
): Promise<AwardAuthority | null> {
  const standing = await standingOf(
    workflow,
    answer,
    row,
    request,
    (id) => boardDecisions.get(id)?.boardId,
  );
  if (standing === null || answer === null) return null;
  const named = answer === 'none' ? null : await workflow.describeAuthority(answer);
  return {
    ...standing,
    requestId: row.approval_request_id,
    approvers: answer === 'none' ? null : answer.approvers,
    holders: named === null ? [] : [...named.roles, ...named.teams],
    boards:
      answer === 'none' || named === null
        ? []
        : answer.boards.map((id, index) => ({ id, name: named.boards[index] ?? id })),
    boardDecision:
      row.board_decision_id === null ? null : (boardDecisions.get(row.board_decision_id) ?? null),
  };
}

/** Plain words for why an award cannot be released yet, for a refusal. */
export function heldBackWords(state: AwardAuthority['state'], amount: string): string {
  switch (state) {
    case 'nobody':
      return `No one may approve an award of ${amount} under your delegated authority, or the authority for it has ended. Change the amount, or ask whoever keeps the delegated authority in Governance to check it.`;
    case 'board':
      return `A board decides awards of ${amount}. Name its decision on the award before releasing it.`;
    case 'waiting':
      return `This award of ${amount} is waiting for approval. Release it once it is approved.`;
    default:
      return `This award of ${amount} needs approval from someone who holds the delegated authority for it. Ask for approval before releasing it.`;
  }
}
