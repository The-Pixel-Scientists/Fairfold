// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Signing a bid off through the platform's approvals (ADR 0038, ADR 0087).
// Asking puts the bid forward as it stands and keeps a copy: whom it asks and
// for how much, the questions with their answers, and the budget. A bid counts as signed off
// only while it still says what was put forward, so a change afterwards
// needs doing again, and nobody has to remember that it does.

import {
  BID_STEP,
  BID_WORKFLOW,
  bidWorkflow,
  type BudgetLine,
  type SettingsInput,
  type SignOff,
  type SignOffState,
  type StageKind,
} from '../contracts/index.ts';
import {
  finderDb,
  iso,
  isoOrNull,
  type FinderContext,
  type FinderDependencies,
  type Tx,
} from './context.ts';

/** What a bid says, as it was put forward to be signed off. */
export interface PutForward {
  readonly funderId: string;
  readonly fundId: string | null;
  readonly currency: string;
  readonly askedMinor: number;
  readonly questions: readonly { readonly question: string; readonly answer: string | null }[];
  readonly budget: readonly Pick<BudgetLine, 'what' | 'year' | 'paidBy' | 'amountMinor'>[];
}

/** The same words and figures in the same order, whatever order jsonb keeps its keys in. */
const said = ({ funderId, fundId, currency, askedMinor, questions, budget }: PutForward): string =>
  JSON.stringify([
    funderId,
    fundId,
    currency,
    askedMinor,
    questions.map(({ question, answer }) => [question, answer]),
    budget.map(({ what, year, paidBy, amountMinor }) => [what, year, paidBy, amountMinor]),
  ]);

/** Whether the organisation's setting asks for a sign-off on a bid of this size. */
export function signOffRequired(
  { signOff, signOffOverMinor }: Pick<SettingsInput, 'signOff' | 'signOffOverMinor'>,
  bid: { readonly askedMinor: number | null; readonly currency: string },
  currency: string,
): boolean {
  if (signOff !== 'over') return signOff === 'always';
  // An amount not in the workspace's own currency cannot be held against the line, so it needs one.
  if (bid.currency !== currency || bid.askedMinor === null) return true;
  return bid.askedMinor > (signOffOverMinor ?? 0);
}

/** The newest request to sign a bid off, whatever became of it, or null for none. */
export async function latestRequest(tx: Tx, bidId: string) {
  const row = await finderDb(tx)
    .selectFrom('finder.bid_approval as l')
    .innerJoin('app.approval_request as q', 'q.id', 'l.approval_request_id')
    .select([
      'q.id',
      'q.status',
      'q.requested_by',
      'q.requested_at',
      'q.required_approvals',
      'q.closed_at',
      'l.put_forward',
    ])
    .where('l.bid_id', '=', bidId)
    .orderBy('q.requested_at', 'desc')
    .orderBy('q.id')
    .limit(1)
    .executeTakeFirst();
  // Written by askSignOff(), in this shape and no other.
  return row === undefined
    ? null
    : { ...row, put_forward: row.put_forward as unknown as PutForward };
}
export type SignOffRequest = NonNullable<Awaited<ReturnType<typeof latestRequest>>>;

function stateOf(
  request: SignOffRequest | null,
  now: PutForward | null,
  required: boolean,
): SignOffState {
  const wanted = required ? 'needed' : 'not_needed';
  switch (request?.status) {
    case 'pending':
      return 'waiting';
    case 'approved':
      return now !== null && said(request.put_forward) === said(now) ? 'signed_off' : 'changed';
    case 'rejected':
      return 'turned_back';
    default:
      return wanted;
  }
}

export async function readSignOff(
  tx: Tx,
  deps: Pick<FinderDependencies, 'members'>,
  member: FinderContext['membership'],
  bid: { readonly id: string; readonly state: StageKind },
  now: PutForward | null,
  required: boolean,
): Promise<SignOff> {
  const request = await latestRequest(tx, bid.id);
  const state = stateOf(request, now, required);
  if (request === null) {
    return { state, required, latest: null, canDecide: false, canWithdraw: false };
  }
  const decisions = await finderDb(tx)
    .selectFrom('app.approval_decision')
    .select(['decided_by', 'outcome'])
    .where('request_id', '=', request.id)
    .execute();
  const approvers = decisions.filter(({ outcome }) => outcome === 'approve');
  const names = await deps.members(tx, [
    request.requested_by,
    ...approvers.map((row) => row.decided_by),
  ]);
  const named = (id: string) => ({ id, name: names.get(id) ?? null });
  const waiting = request.status === 'pending';
  return {
    state,
    required,
    latest: {
      askedBy: named(request.requested_by),
      askedAt: iso(request.requested_at),
      askedMinor: request.put_forward.askedMinor,
      approvals: approvers.length,
      approvalsNeeded: request.required_approvals,
      signedOffBy: approvers.map((row) => named(row.decided_by)),
      closedAt: isoOrNull(request.closed_at),
    },
    canDecide:
      waiting &&
      member.permissions.has('finder.bids.sign_off') &&
      member.permissions.has('platform.approvals.decide') &&
      request.requested_by !== member.id &&
      !decisions.some((decision) => decision.decided_by === member.id),
    canWithdraw: waiting && request.requested_by === member.id,
  };
}

/** Asks for a bid to be signed off as it stands. */
export async function requestSignOff(
  tx: Tx,
  context: FinderContext,
  bidId: string,
  now: PutForward,
): Promise<void> {
  const requestId = await context.workflow.request({
    definitionKey: BID_WORKFLOW,
    stepId: BID_STEP,
  });
  await finderDb(tx)
    .insertInto('finder.bid_approval')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      bid_id: bidId,
      approval_request_id: requestId,
      put_forward: JSON.stringify(now),
    }))
    .execute();
}

/** The caller, from the session, as the platform names it. */
interface Reader {
  readonly userId: string;
  readonly membershipId: string;
}

/** The workflow Bid Manager ships, for the platform's list of approval kinds. Its routes cover every bid. */
export const finderApprovalKinds = [
  {
    definition: bidWorkflow,
    decidedInTool: true,
    subjects: {
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await finderDb(tx)
          .selectFrom('finder.bid_approval')
          .select(['approval_request_id', 'bid_id'])
          .where('approval_request_id', 'in', [...requestIds])
          .execute();
        return new Map(rows.map((row) => [row.approval_request_id, row.bid_id]));
      },
    },
  },
] as const;
