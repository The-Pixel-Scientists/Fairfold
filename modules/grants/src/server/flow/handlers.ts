// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The flow designer's routes, a submission's flow, and moves that wait for
// sign-off (contracts/flow), matched with their contracts in
// apps/api/src/modules.ts. A move along a path that needs sign-off becomes a
// request in the approval engine (ADR 0038) and a grants.stage_move row that
// links to it. One signed off through these routes moves at once, in the same
// transaction; one signed off from the approvals inbox waits, signed off, for
// whoever triages to complete it here. Audit events record ids and states,
// never a condition's value: what a flow said before is kept beside its event.

import { LANGUAGE, fieldsFor } from '@pixel-scientists/domain/platform';

import type { Permission } from '@pixel-scientists/domain/platform';

import {
  STAGE_MOVE_STEP,
  STAGE_MOVE_WORKFLOW,
  type Flow,
  type FlowOptions,
  type Round,
  type RoundFlow,
  type StageMove,
  type SubmissionFlow,
} from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import { baseCurrency, tenantFields } from '../award/fields.ts';
import { recordConfig } from '../programme/change.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import { readRound } from '../programme/read.ts';
import type { Tx } from '../programme/tables.ts';
import { earlierWords } from '../changed-lines.ts';
import { flowWords } from './words.ts';
import { fingerprint, moveRule } from './evaluate.ts';
import {
  arrive,
  factsFor,
  flowDb,
  flowProblems,
  flowTargets,
  latestQuestions,
  readFlow,
  stagesOf,
  type ActingContext,
} from './store.ts';

type RejectionCode =
  'incorrect_details' | 'missing_evidence' | 'outside_policy' | 'duplicate' | 'other';

/** The request context, with what the approval engine needs. */
export interface FlowContext extends ActingContext {
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<string> };
  readonly workflow: {
    request(input: { definitionKey: string; stepId: string }): Promise<string>;
    decide(
      requestId: string,
      decision:
        | { readonly outcome: 'approve' }
        | { readonly outcome: 'reject'; readonly reasonCode: RejectionCode },
    ): Promise<{ readonly status: string }>;
    withdraw(
      requestId: string,
      reasonCode: 'no_longer_needed' | 'made_in_error' | 'changes_needed',
    ): Promise<unknown>;
  };
}

export interface FlowArgs<I> {
  readonly tx: Tx;
  readonly context: FlowContext;
  readonly input: I;
}

type RoundParams = { params: { roundId: string } };
type SubmissionParams = { params: { submissionId: string } };
type MoveParams = { params: { submissionId: string; moveId: string } };

export type FlowDependencies = Pick<GrantsDependencies, 'notFound' | 'refuse' | 'recordConfig'> & {
  readonly membersWith: (tx: Tx, permission: Permission) => Promise<readonly string[]>;
};

const messages = {
  noPath: 'The round’s flow has no path from its stage to that one.',
  conditions: 'This application does not meet the conditions of the path to that stage.',
  waiting: 'A move for this application is already waiting for sign-off.',
  notWaiting: 'This move is not waiting any more. Read the application again.',
  notYours: 'Only whoever asked for this move can withdraw it.',
  notSignedOff: 'This move has not been signed off yet.',
  moved: 'This application has moved on since the move was asked for, so it can’t be made.',
  withdrawn: 'The applicant withdrew this application, so it can no longer move.',
  flow: 'The flow names things the round or your organisation does not have. Fix them, then save again.',
} as const;

/** What a move did to one application. */
export type MoveOutcome = 'moved' | 'waiting';

/** Moves an application into a stage: the stage, its transition, its audit event and the stage's actions. */
export async function makeMove(
  tx: Tx,
  context: ActingContext,
  flow: Flow | null,
  application: { readonly id: string; readonly roundId: string; readonly stageId: string },
  toStageId: string,
): Promise<void> {
  const db = flowDb(tx);
  await db
    .updateTable('grants.application')
    .set({ stage_id: toStageId, updated_by: context.membership.id })
    .where('id', '=', application.id)
    .execute();
  await tx
    .$extendTables<{
      'grants.stage_transition': {
        tenant_id: unknown;
        round_id: string;
        application_id: string;
        from_stage_id: string | null;
        to_stage_id: string;
        moved_by: string;
      };
    }>()
    .insertInto('grants.stage_transition')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      round_id: application.roundId,
      application_id: application.id,
      from_stage_id: application.stageId,
      to_stage_id: toStageId,
      moved_by: context.membership.id,
    }))
    .execute();
  await context.audit.record({
    action: 'grants.application.stage_changed',
    entityId: application.id,
    changes: {
      'grants.application.stage_id': { before: application.stageId, after: toStageId },
    },
  });
  await arrive(tx, context, flow, application, toStageId);
}

export type MoveRow = {
  id: string;
  application_id: string;
  from_stage_id: string;
  to_stage_id: string;
  path_id: string;
  status: StageMove['status'];
  approval_request_id: string;
  created_by: string;
  created_at: Date;
};

const moves = (tx: Tx) =>
  tx.$extendTables<{
    'grants.stage_move': Omit<MoveRow, 'id' | 'status' | 'created_at'> & {
      id: { __select__: string; __insert__: never; __update__: never };
      status: { __select__: MoveRow['status']; __insert__: never; __update__: MoveRow['status'] };
      created_at: { __select__: Date; __insert__: never; __update__: never };
      tenant_id: { __select__: string; __insert__: unknown; __update__: never };
      round_id: string;
      settled_by: { __select__: string | null; __insert__: never; __update__: string };
    };
    'app.approval_request': {
      id: string;
      status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
      requested_by: string;
      required_approvals: number;
    };
    'app.approval_decision': { request_id: string; decided_by: string; outcome: string };
  }>();

/** The move waiting for the application, if any. */
async function waitingMove(tx: Tx, applicationId: string) {
  const row = await moves(tx)
    .selectFrom('grants.stage_move')
    .select([
      'id',
      'application_id',
      'from_stage_id',
      'to_stage_id',
      'path_id',
      'status',
      'approval_request_id',
      'created_by',
      'created_at',
    ])
    .where('application_id', '=', applicationId)
    .where('status', '=', 'requested')
    .executeTakeFirst();
  return row;
}

/** The status of an approval request. */
async function requestStatus(tx: Tx, requestId: string) {
  const row = await moves(tx)
    .selectFrom('app.approval_request')
    .select('status')
    .where('id', '=', requestId)
    .executeTakeFirstOrThrow();
  return row.status;
}

/**
 * Why the round's flow stops an application moving to a stage, or nothing.
 * A waiting move whose request was rejected or withdrawn from the approvals
 * inbox is settled here first, so it no longer stands in the way.
 */
export async function flowRefusal(
  tx: Tx,
  context: ActingContext,
  flow: Flow | null,
  application: { readonly id: string; readonly stageId: string },
  toStageId: string,
): Promise<string | undefined> {
  if (flow === null) return undefined;
  const rule = moveRule(flow, application.stageId, toStageId, await factsFor(tx, application.id));
  if (!rule.allowed) return rule.why === 'no_path' ? messages.noPath : messages.conditions;
  const pending = await waitingMove(tx, application.id);
  if (pending === undefined) return undefined;
  const status = await requestStatus(tx, pending.approval_request_id);
  if (status === 'rejected' || status === 'withdrawn') {
    await moves(tx)
      .updateTable('grants.stage_move')
      .set({ status, settled_by: context.membership.id })
      .where('id', '=', pending.id)
      .execute();
    return undefined;
  }
  return messages.waiting;
}

/**
 * Moves an application the flow allows to move, or asks for sign-off where
 * its path needs it. The caller has checked flowRefusal first.
 */
export async function startFlowMove(
  tx: Tx,
  context: FlowContext,
  flow: Flow | null,
  application: { readonly id: string; readonly roundId: string; readonly stageId: string },
  toStageId: string,
): Promise<MoveOutcome> {
  const rule =
    flow === null
      ? null
      : moveRule(flow, application.stageId, toStageId, await factsFor(tx, application.id));
  if (rule === null || !rule.allowed || !rule.signOff || rule.path === null) {
    await makeMove(tx, context, flow, application, toStageId);
    return 'moved';
  }
  const requestId = await context.workflow.request({
    definitionKey: STAGE_MOVE_WORKFLOW,
    stepId: STAGE_MOVE_STEP,
  });
  await moves(tx)
    .insertInto('grants.stage_move')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      application_id: application.id,
      round_id: application.roundId,
      from_stage_id: application.stageId,
      to_stage_id: toStageId,
      path_id: rule.path?.id ?? 'path',
      approval_request_id: requestId,
      created_by: context.membership.id,
    }))
    .execute();
  await context.audit.record({
    action: 'grants.application.stage_move_requested',
    entityId: application.id,
    changes: {
      'grants.stage_move.from_stage_id': { after: application.stageId },
      'grants.stage_move.to_stage_id': { after: toStageId },
    },
  });
  return 'waiting';
}

export function flowHandlers(deps: FlowDependencies) {
  /** The round, or a 404. */
  async function round(tx: Tx, roundId: string, lock = false) {
    const found = await readRound(tx, roundId, lock);
    if (found === undefined) throw deps.notFound();
    return found;
  }

  async function getRoundFlow({ tx, input }: FlowArgs<RoundParams>): Promise<RoundFlow> {
    const { updatedAt } = await round(tx, input.params.roundId);
    return { flow: await readFlow(tx, input.params.roundId), updatedAt };
  }

  /** A flow as the round's history keeps it, with the names it has now. */
  async function inWords(tx: Tx, { id, budget }: Round, flow: Flow): Promise<string> {
    const db = flowDb(tx);
    const owners = flow.actions.flatMap((action) => (action.do === 'owner' ? [action.member] : []));
    return flowWords(flow, {
      stages: await stagesOf(tx, id),
      members: [...(await namesOf(tx, owners))].map(([member, name]) => ({ id: member, name })),
      teams: await db.selectFrom('app.team').select(['id', 'name']).execute(),
      labels: await db.selectFrom('grants.label').select(['id', 'name']).execute(),
      questions: await latestQuestions(tx, id),
      fields: await tenantFields(tx),
      currency: budget.currency,
      baseCurrency: await baseCurrency(tx),
    });
  }

  async function setRoundFlow({
    tx,
    context,
    input,
  }: FlowArgs<RoundParams & { body: { flow: Flow | null } }>): Promise<RoundFlow> {
    const { roundId } = input.params;
    const found = await round(tx, roundId, true);
    const before = await readFlow(tx, roundId, true);
    const flow = input.body.flow;
    if (flow !== null) {
      const stages = await stagesOf(tx, roundId);
      const questions = await latestQuestions(tx, roundId);
      const targets = await flowTargets(tx, await deps.membersWith(tx, 'grants.applications.read'));
      const problems = flowProblems(flow, {
        stages: new Set(stages.map(({ id }) => id)),
        questions: new Map(questions.map((question) => [question.id, question.type])),
        fields: await tenantFields(tx),
        members: targets.readers,
        teams: new Set(targets.teams.map(({ id }) => id)),
        labels: new Set(targets.labels.map(({ id }) => id)),
      });
      if (problems.length > 0) throw deps.refuse(400, messages.flow, problems);
    }
    if (fingerprint(before) === fingerprint(flow)) {
      return { flow: before, updatedAt: found.updatedAt };
    }
    const earlier = before === null ? null : earlierWords(await inWords(tx, found, before));
    await flowDb(tx)
      .updateTable('grants.round')
      .set({ flow: flow === null ? null : JSON.stringify(flow) })
      .where('id', '=', roundId)
      .execute();
    const counts = (value: Flow | null) => ({
      'flow.open': value?.open ?? null,
      'flow.arrivalRules': value?.arrival.length ?? null,
      'flow.paths': value?.paths.length ?? null,
      'flow.actions': value?.actions.length ?? null,
      'flow.fingerprint': value === null ? null : fingerprint(value),
    });
    const was = counts(before);
    const now = counts(flow);
    const diff = (Object.keys(now) as (keyof typeof now)[])
      .filter((key) => was[key] !== now[key])
      .map((path) => ({ path, from: was[path], to: now[path] }));
    await recordConfig(deps, tx, context, 'grants.round', roundId, diff);
    await context.audit.record({
      action: 'grants.round.flow_changed',
      entityId: roundId,
      changes: {},
      earlier: { 'grants.round.flow': earlier },
    });
    return { flow, updatedAt: (await round(tx, roundId)).updatedAt };
  }

  async function getFlowOptions({ tx, input }: FlowArgs<RoundParams>): Promise<FlowOptions> {
    const { roundId } = input.params;
    const found = await round(tx, roundId);
    const questions = await latestQuestions(tx, roundId);
    const fields = await tenantFields(tx);
    const readers = await deps.membersWith(tx, 'grants.applications.read');
    const targets = await flowTargets(tx, readers);
    const names = await namesOf(tx, readers);
    return {
      questions: questions
        .filter((question) => question.type !== 'file' && question.type !== 'table')
        .map((question) => ({
          id: question.id,
          label: question.label,
          type: question.type,
          options: 'options' in question ? question.options : [],
        })),
      fields: (['grant', 'organisation'] as const).flatMap((record) =>
        fieldsFor(fields, record).map((field) => ({
          record,
          key: field.key,
          label: field.label,
          type: field.type,
          options: field.options,
        })),
      ),
      members: readers
        .map((id) => ({ id, name: names.get(id) ?? 'A member without a name' }))
        .sort((a, b) => a.name.localeCompare(b.name, LANGUAGE)),
      teams: targets.teams,
      labels: targets.labels,
      currency: found.budget.currency,
      baseCurrency: await baseCurrency(tx),
      budgetLines: found.budgetRequest !== 'none',
    };
  }

  /** A submitted application, locked when asked, or a 404. */
  async function submission(tx: Tx, submissionId: string, lock = false) {
    const query = flowDb(tx)
      .selectFrom('grants.application')
      .select(['id', 'round_id', 'stage_id', 'status'])
      .where('id', '=', submissionId)
      .where('status', '<>', 'draft');
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined || row.stage_id === null) throw deps.notFound();
    return { id: row.id, roundId: row.round_id, stageId: row.stage_id, status: row.status };
  }

  async function approvalOf(tx: Tx, context: FlowContext, row: MoveRow) {
    const db = moves(tx);
    const request = await db
      .selectFrom('app.approval_request')
      .select(['id', 'status', 'requested_by', 'required_approvals'])
      .where('id', '=', row.approval_request_id)
      .executeTakeFirstOrThrow();
    const decisions = await db
      .selectFrom('app.approval_decision')
      .select(['decided_by', 'outcome'])
      .where('request_id', '=', request.id)
      .execute();
    const approvers = new Set(
      decisions
        .filter((d) => d.outcome === 'approve' && d.decided_by !== request.requested_by)
        .map((d) => d.decided_by),
    );
    const may =
      context.membership.permissions.has('platform.approvals.decide') &&
      context.membership.permissions.has('grants.stage_moves.approve');
    return {
      requestId: request.id,
      status: request.status,
      approvals: approvers.size,
      requiredApprovals: request.required_approvals,
      canDecide:
        may &&
        request.status === 'pending' &&
        request.requested_by !== context.membership.id &&
        !decisions.some((d) => d.decided_by === context.membership.id),
    };
  }

  async function view(tx: Tx, context: FlowContext, submissionId: string): Promise<SubmissionFlow> {
    const application = await submission(tx, submissionId);
    const flow = await readFlow(tx, application.roundId);
    const stages = await stagesOf(tx, application.roundId);
    const names = new Map(stages.map(({ id, name }) => [id, name]));
    const facts = await factsFor(tx, application.id);
    const next = stages
      .filter(({ id }) => id !== application.stageId)
      .flatMap((stage) => {
        const rule = moveRule(flow, application.stageId, stage.id, facts);
        if (!rule.allowed) return [];
        const label = rule.path?.label ?? '';
        return [
          {
            stage: { id: stage.id, name: stage.name },
            label: label === '' ? `Move to ${stage.name}` : label,
            signOff: rule.signOff,
          },
        ];
      });
    let waiting: StageMove | null = null;
    // A withdrawn application moves nowhere, so nothing waits on it.
    const row =
      application.status === 'withdrawn' ? undefined : await waitingMove(tx, application.id);
    const approval = row === undefined ? undefined : await approvalOf(tx, context, row);
    if (
      row !== undefined &&
      approval !== undefined &&
      approval.status !== 'rejected' &&
      approval.status !== 'withdrawn'
    ) {
      const requester = (await namesOf(tx, [row.created_by])).get(row.created_by);
      waiting = {
        id: row.id,
        fromStage: { id: row.from_stage_id, name: names.get(row.from_stage_id) ?? 'A stage' },
        toStage: { id: row.to_stage_id, name: names.get(row.to_stage_id) ?? 'A stage' },
        status: row.status,
        requestedBy: { id: row.created_by, name: requester ?? 'A member without a name' },
        requestedAt: row.created_at.toISOString(),
        mine: row.created_by === context.membership.id,
        approval,
      };
    }
    return { next, waiting };
  }

  async function getSubmissionFlow({
    tx,
    context,
    input,
  }: FlowArgs<SubmissionParams>): Promise<SubmissionFlow> {
    return view(tx, context, input.params.submissionId);
  }

  /**
   * The waiting move named, on a locked application, or a refusal. The
   * database keeps a withdrawn application as it was, so a move on one is
   * neither made nor answered (#441).
   */
  async function namedMove(tx: Tx, context: FlowContext, params: MoveParams['params']) {
    const application = await submission(tx, params.submissionId, true);
    const row = await waitingMove(tx, application.id);
    if (row?.id !== params.moveId) {
      const any = await moves(tx)
        .selectFrom('grants.stage_move')
        .select('id')
        .where('id', '=', params.moveId)
        .where('application_id', '=', application.id)
        .executeTakeFirst();
      if (any === undefined) throw deps.notFound();
      throw deps.refuse(409, messages.notWaiting);
    }
    if (application.status === 'withdrawn') throw deps.refuse(409, messages.withdrawn);
    return { application, row };
  }

  /** Makes a signed-off move, or supersedes it when the application has moved on. */
  async function complete(
    tx: Tx,
    context: FlowContext,
    application: Awaited<ReturnType<typeof submission>>,
    row: MoveRow,
  ) {
    if (application.stageId !== row.from_stage_id) {
      await moves(tx)
        .updateTable('grants.stage_move')
        .set({ status: 'superseded', settled_by: context.membership.id })
        .where('id', '=', row.id)
        .execute();
      throw deps.refuse(409, messages.moved);
    }
    const flow = await readFlow(tx, application.roundId);
    await moves(tx)
      .updateTable('grants.stage_move')
      .set({ status: 'moved', settled_by: context.membership.id })
      .where('id', '=', row.id)
      .execute();
    await makeMove(tx, context, flow, application, row.to_stage_id);
  }

  async function approveStageMove({
    tx,
    context,
    input,
  }: FlowArgs<MoveParams>): Promise<SubmissionFlow> {
    const { application, row } = await namedMove(tx, context, input.params);
    const decided = await context.workflow.decide(row.approval_request_id, { outcome: 'approve' });
    if (decided.status === 'approved') await complete(tx, context, application, row);
    return view(tx, context, application.id);
  }

  async function rejectStageMove({
    tx,
    context,
    input,
  }: FlowArgs<MoveParams & { body: { reasonCode: RejectionCode } }>): Promise<SubmissionFlow> {
    const { application, row } = await namedMove(tx, context, input.params);
    await context.workflow.decide(row.approval_request_id, {
      outcome: 'reject',
      reasonCode: input.body.reasonCode,
    });
    await moves(tx)
      .updateTable('grants.stage_move')
      .set({ status: 'rejected', settled_by: context.membership.id })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.stage_move_rejected',
      entityId: application.id,
      changes: { 'grants.stage_move.status': { before: 'requested', after: 'rejected' } },
    });
    return view(tx, context, application.id);
  }

  async function withdrawStageMove({
    tx,
    context,
    input,
  }: FlowArgs<MoveParams>): Promise<SubmissionFlow> {
    const { application, row } = await namedMove(tx, context, input.params);
    if (row.created_by !== context.membership.id) throw deps.refuse(409, messages.notYours);
    const approval = await approvalOf(tx, context, row);
    if (approval.status === 'pending') {
      await context.workflow.withdraw(row.approval_request_id, 'no_longer_needed');
    }
    await moves(tx)
      .updateTable('grants.stage_move')
      .set({ status: 'withdrawn', settled_by: context.membership.id })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.stage_move_withdrawn',
      entityId: application.id,
      changes: { 'grants.stage_move.status': { before: 'requested', after: 'withdrawn' } },
    });
    return view(tx, context, application.id);
  }

  async function completeStageMove({
    tx,
    context,
    input,
  }: FlowArgs<MoveParams>): Promise<SubmissionFlow> {
    const { application, row } = await namedMove(tx, context, input.params);
    const approval = await approvalOf(tx, context, row);
    if (approval.status !== 'approved') throw deps.refuse(409, messages.notSignedOff);
    await complete(tx, context, application, row);
    return view(tx, context, application.id);
  }

  return {
    getRoundFlow,
    setRoundFlow,
    getFlowOptions,
    getSubmissionFlow,
    approveStageMove,
    rejectStageMove,
    withdrawStageMove,
    completeStageMove,
  };
}
