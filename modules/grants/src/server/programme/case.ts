// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A programme's case (#208, migration 0286), matched with its contracts in
// apps/api/src/modules.ts. The case row names its approval request; where
// approval stands is the request's own status, so a case approved or
// rejected from the approvals inbox reads the same as one decided here.
// Changing a case that is not waiting clears its request, so an approved
// case is approved again. The audit records ids, the activity, the budget
// and who sponsors and holds it, never the words of the case.

import type { Permission } from '@pixel-scientists/domain/platform';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import type {
  ApprovalSummary,
  BoardDecisionChoice,
  CaseStatus,
  ProgrammeCase,
  ProgrammeCaseChoices,
  ProgrammeCaseInput,
} from '../../contracts/index.ts';
import {
  caseMessages,
  PROGRAMME_CASE_STEP,
  PROGRAMME_CASE_WORKFLOW,
} from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import type { AwardContext } from '../award/handlers.ts';
import type { MessageDependencies } from '../messages/context.ts';
import type { Tx } from './tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type CaseTables = {
  'grants.programme_case': {
    id: Generated<string>;
    tenant_id: string;
    programme_id: string;
    activity: Generated<string>;
    need: Generated<string>;
    strategic_fit: Generated<string>;
    outcomes: Generated<string>;
    indicators: Generated<string>;
    risks: Generated<string>;
    sponsor_id: string | null;
    budget_holder_id: string | null;
    budget_minor: string | null;
    approval_request_id: string | null;
    board_decision_id: string | null;
    created_by: string;
    created_at: Generated<Date>;
    updated_by: string;
    updated_at: Generated<Date>;
  };
  'grants.programme': { id: string };
  'app.approval_request': {
    id: string;
    status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
    requested_by: string;
    required_approvals: number;
  };
  'app.approval_decision': { request_id: string; decided_by: string; outcome: string };
};

const caseDb = (tx: Tx) => tx.$extendTables<CaseTables>();

/** A board's decision with what says whether it can approve one award. */
export interface BoardDecisionFacts extends BoardDecisionChoice {
  /** False for a refusal, a deferral or a lost vote. */
  readonly approves: boolean;
  /** The organisations it is about; empty when it names none. */
  readonly organisationIds: readonly string[];
}

/** The decision as a page shows it. */
export const asBoardChoice = ({
  id,
  title,
  outcome,
  decidedOn,
  board,
  boardId,
}: BoardDecisionChoice): BoardDecisionChoice => ({
  id,
  title,
  outcome,
  decidedOn,
  board,
  boardId,
});

/** Board decisions, read through Governance's own server, composed in the API. */
export interface BoardDecisions {
  /** Recent decisions to pick from; none where Governance is off. */
  choices(tx: Tx): Promise<readonly BoardDecisionFacts[]>;
  /** The named decisions that still exist. */
  byIds(tx: Tx, ids: readonly string[]): Promise<readonly BoardDecisionFacts[]>;
}

export interface CaseDependencies {
  readonly membersWith: (tx: Tx, permission: Permission) => Promise<readonly string[]>;
  readonly boardDecisions: BoardDecisions;
}

type Args<I> = { readonly tx: Tx; readonly context: AwardContext; readonly input: I };
type OneProgramme = { params: { programmeId: string } };

type RejectionCode =
  'incorrect_details' | 'missing_evidence' | 'outside_policy' | 'duplicate' | 'other';

// The audited fields, by their classified column ids.
const CASE = 'grants.programme_case.id';
const ACTIVITY = 'grants.programme_case.activity';
const SPONSOR = 'grants.programme_case.sponsor_id';
const HOLDER = 'grants.programme_case.budget_holder_id';
const BUDGET = 'grants.programme_case.budget_minor';
const BOARD = 'grants.programme_case.board_decision_id';
const REQUEST = 'grants.programme_case.approval_request_id';

/** Who may name a sponsor or budget holder: anyone who manages programmes. */
const STAFF: Permission = 'grants.programmes.manage';

const asMinor = (value: string | null) => (value === null ? null : Number(value));

/** What must be written before a case goes forward. */
const completeCase = (row: {
  need: string;
  strategic_fit: string;
  outcomes: string;
  budget_minor: string | null;
}) =>
  row.need !== '' && row.strategic_fit !== '' && row.outcomes !== '' && row.budget_minor !== null;

const statusOf = (requestId: string | null, approval: ApprovalSummary | undefined): CaseStatus => {
  if (requestId === null) return 'draft';
  if (approval === undefined) return 'draft';
  return approval.status === 'pending' ? 'waiting' : approval.status;
};

export function programmeCaseHandlers(
  deps: Pick<MessageDependencies, 'notFound' | 'refuse'> & CaseDependencies,
) {
  async function programmeOf(tx: Tx, programmeId: string) {
    const programme = await caseDb(tx)
      .selectFrom('grants.programme')
      .select('id')
      .where('id', '=', programmeId)
      .forNoKeyUpdate()
      .executeTakeFirst();
    if (programme === undefined) throw deps.notFound();
    return programme;
  }

  const selectCase = (tx: Tx, programmeId: string) =>
    caseDb(tx)
      .selectFrom('grants.programme_case')
      .selectAll()
      .where('programme_id', '=', programmeId)
      .executeTakeFirst();

  async function approvalOf(
    tx: Tx,
    member: AwardContext['membership'],
    requestId: string | null,
  ): Promise<{ summary?: ApprovalSummary; requestedBy?: string }> {
    if (requestId === null) return {};
    const db = caseDb(tx);
    const request = await db
      .selectFrom('app.approval_request')
      .select(['id', 'status', 'requested_by', 'required_approvals'])
      .where('id', '=', requestId)
      .executeTakeFirst();
    if (request === undefined) return {};
    const decisions = await db
      .selectFrom('app.approval_decision')
      .select(['decided_by', 'outcome'])
      .where('request_id', '=', requestId)
      .execute();
    const approvers = new Set(
      decisions
        .filter((d) => d.outcome === 'approve' && d.decided_by !== request.requested_by)
        .map((d) => d.decided_by),
    );
    const mayDecide =
      member.permissions.has('platform.approvals.decide') &&
      member.permissions.has('grants.programmes.approve');
    return {
      requestedBy: request.requested_by,
      summary: {
        requestId: request.id,
        status: request.status,
        approvals: approvers.size,
        requiredApprovals: request.required_approvals,
        canDecide:
          mayDecide &&
          request.status === 'pending' &&
          request.requested_by !== member.id &&
          !decisions.some((decision) => decision.decided_by === member.id),
      },
    };
  }

  async function view(
    tx: Tx,
    member: AwardContext['membership'],
    programmeId: string,
  ): Promise<ProgrammeCase> {
    const row = await selectCase(tx, programmeId);
    if (row === undefined) {
      return {
        programmeId,
        status: 'none',
        activity: 'grant_making',
        need: '',
        strategicFit: '',
        outcomes: '',
        indicators: '',
        risks: '',
        sponsor: null,
        budgetHolder: null,
        budgetMinor: null,
        boardDecision: null,
        approval: null,
        requestedBy: null,
        mine: false,
        complete: false,
        updatedAt: null,
        updatedBy: null,
      };
    }
    const { summary, requestedBy } = await approvalOf(tx, member, row.approval_request_id);
    const [names, decisions] = await Promise.all([
      namesOf(
        tx,
        [row.sponsor_id, row.budget_holder_id, row.updated_by, requestedBy ?? null].flatMap((id) =>
          id === null ? [] : [id],
        ),
      ),
      row.board_decision_id === null
        ? Promise.resolve([])
        : deps.boardDecisions.byIds(tx, [row.board_decision_id]),
    ]);
    const person = (id: string | null | undefined) =>
      id === null || id === undefined ? null : { membershipId: id, name: names.get(id) ?? null };
    return {
      programmeId,
      status: statusOf(row.approval_request_id, summary),
      activity: row.activity === 'direct_charitable' ? 'direct_charitable' : 'grant_making',
      need: row.need,
      strategicFit: row.strategic_fit,
      outcomes: row.outcomes,
      indicators: row.indicators,
      risks: row.risks,
      sponsor: person(row.sponsor_id),
      budgetHolder: person(row.budget_holder_id),
      budgetMinor: asMinor(row.budget_minor),
      boardDecision: decisions[0] === undefined ? null : asBoardChoice(decisions[0]),
      approval: summary ?? null,
      requestedBy: person(requestedBy),
      mine: requestedBy === member.id,
      complete: completeCase(row),
      updatedAt: row.updated_at.toISOString(),
      updatedBy: person(row.updated_by),
    };
  }

  const refuse = (field: string, message: string, status: 400 | 409 = 400) =>
    deps.refuse(status, message, [{ field, message }]);

  async function checkNames(tx: Tx, body: ProgrammeCaseInput) {
    const staff = new Set(await deps.membersWith(tx, STAFF));
    if (body.sponsorId !== null && !staff.has(body.sponsorId)) {
      throw refuse('body.sponsorId', caseMessages.notStaff);
    }
    if (body.budgetHolderId !== null && !staff.has(body.budgetHolderId)) {
      throw refuse('body.budgetHolderId', caseMessages.notStaff);
    }
    if (body.boardDecisionId !== null) {
      const found = await deps.boardDecisions.byIds(tx, [body.boardDecisionId]);
      if (found.length === 0) throw refuse('body.boardDecisionId', caseMessages.noBoardDecision);
    }
  }

  async function getProgrammeCase({ tx, context, input }: Args<OneProgramme>) {
    const { id } = await programmeOf(tx, input.params.programmeId);
    return view(tx, context.membership, id);
  }

  async function listProgrammeCaseChoices({ tx }: Args<unknown>): Promise<ProgrammeCaseChoices> {
    const ids = await deps.membersWith(tx, STAFF);
    const [names, boardDecisions] = await Promise.all([
      namesOf(tx, ids),
      deps.boardDecisions.choices(tx),
    ]);
    const members = ids
      .map((membershipId) => ({ membershipId, name: names.get(membershipId) ?? null }))
      .sort(
        (a, b) =>
          (a.name === null ? 1 : 0) - (b.name === null ? 1 : 0) ||
          (a.name ?? '').localeCompare(b.name ?? '', LANGUAGE) ||
          a.membershipId.localeCompare(b.membershipId),
      );
    return { members, boardDecisions: boardDecisions.map(asBoardChoice) };
  }

  async function saveProgrammeCase({
    tx,
    context,
    input,
  }: Args<OneProgramme & { body: ProgrammeCaseInput }>): Promise<ProgrammeCase> {
    const { id: programmeId } = await programmeOf(tx, input.params.programmeId);
    const body = input.body;
    await checkNames(tx, body);
    const db = caseDb(tx);
    const before = await selectCase(tx, programmeId);
    const values = {
      activity: body.activity,
      need: body.need,
      strategic_fit: body.strategicFit,
      outcomes: body.outcomes,
      indicators: body.indicators,
      risks: body.risks,
      sponsor_id: body.sponsorId,
      budget_holder_id: body.budgetHolderId,
      budget_minor: body.budgetMinor === null ? null : String(body.budgetMinor),
      board_decision_id: body.boardDecisionId,
      updated_by: context.membership.id,
    };
    let caseId: string;
    let requestBefore: string | null = null;
    if (before === undefined) {
      const added = await db
        .insertInto('grants.programme_case')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          programme_id: programmeId,
          ...values,
          created_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      caseId = added.id;
    } else {
      caseId = before.id;
      requestBefore = before.approval_request_id;
      const { summary } = await approvalOf(tx, context.membership, before.approval_request_id);
      if (summary?.status === 'pending') {
        throw deps.refuse(409, caseMessages.waiting);
      }
      await db
        .updateTable('grants.programme_case')
        .set({ ...values, approval_request_id: null })
        .where('id', '=', before.id)
        .execute();
    }
    await context.audit.record({
      action: 'grants.programme.case_saved',
      entityId: programmeId,
      changes: {
        [CASE]: before === undefined ? { after: caseId } : { before: caseId, after: caseId },
        [ACTIVITY]: { before: before?.activity ?? null, after: body.activity },
        [SPONSOR]: { before: before?.sponsor_id ?? null, after: body.sponsorId },
        [HOLDER]: { before: before?.budget_holder_id ?? null, after: body.budgetHolderId },
        [BUDGET]: { before: asMinor(before?.budget_minor ?? null), after: body.budgetMinor },
        [BOARD]: { before: before?.board_decision_id ?? null, after: body.boardDecisionId },
        ...(requestBefore === null ? {} : { [REQUEST]: { before: requestBefore, after: null } }),
      },
    });
    return view(tx, context.membership, programmeId);
  }

  /** The case, locked, or a refusal when there is none. */
  async function caseOf(tx: Tx, programmeId: string) {
    const row = await caseDb(tx)
      .selectFrom('grants.programme_case')
      .selectAll()
      .where('programme_id', '=', programmeId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.refuse(409, caseMessages.incomplete);
    return row;
  }

  async function submitProgrammeCase({ tx, context, input }: Args<OneProgramme>) {
    const { id: programmeId } = await programmeOf(tx, input.params.programmeId);
    const row = await caseOf(tx, programmeId);
    const { summary } = await approvalOf(tx, context.membership, row.approval_request_id);
    if (summary?.status === 'pending') throw deps.refuse(409, caseMessages.waiting);
    if (summary?.status === 'approved') throw deps.refuse(409, caseMessages.approved);
    if (!completeCase(row)) throw deps.refuse(409, caseMessages.incomplete);
    const requestId = await context.workflow.request({
      definitionKey: PROGRAMME_CASE_WORKFLOW,
      stepId: PROGRAMME_CASE_STEP,
    });
    await caseDb(tx)
      .updateTable('grants.programme_case')
      .set({ approval_request_id: requestId, updated_by: context.membership.id })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.programme.case_submitted',
      entityId: programmeId,
      changes: {
        [CASE]: { before: row.id, after: row.id },
        [REQUEST]: { before: row.approval_request_id, after: requestId },
      },
    });
    return view(tx, context.membership, programmeId);
  }

  /** The case's waiting request, or a refusal. */
  async function waiting(tx: Tx, context: AwardContext, programmeId: string) {
    const row = await caseOf(tx, programmeId);
    const { summary, requestedBy } = await approvalOf(
      tx,
      context.membership,
      row.approval_request_id,
    );
    if (row.approval_request_id === null || summary?.status !== 'pending') {
      throw deps.refuse(409, caseMessages.notWaiting);
    }
    return { row, requestId: row.approval_request_id, requestedBy };
  }

  async function approveProgrammeCase({ tx, context, input }: Args<OneProgramme>) {
    const { id: programmeId } = await programmeOf(tx, input.params.programmeId);
    const { row, requestId } = await waiting(tx, context, programmeId);
    const decided = await context.workflow.decide(requestId, { outcome: 'approve' });
    if (decided.status === 'approved') {
      await context.audit.record({
        action: 'grants.programme.case_approved',
        entityId: programmeId,
        changes: { [CASE]: { before: row.id, after: row.id }, [REQUEST]: { after: requestId } },
      });
    }
    return view(tx, context.membership, programmeId);
  }

  async function rejectProgrammeCase({
    tx,
    context,
    input,
  }: Args<OneProgramme & { body: { reasonCode: RejectionCode } }>) {
    const { id: programmeId } = await programmeOf(tx, input.params.programmeId);
    const { row, requestId } = await waiting(tx, context, programmeId);
    await context.workflow.decide(requestId, {
      outcome: 'reject',
      reasonCode: input.body.reasonCode,
    });
    await context.audit.record({
      action: 'grants.programme.case_rejected',
      entityId: programmeId,
      changes: { [CASE]: { before: row.id, after: row.id }, [REQUEST]: { after: requestId } },
    });
    return view(tx, context.membership, programmeId);
  }

  async function withdrawProgrammeCase({ tx, context, input }: Args<OneProgramme>) {
    const { id: programmeId } = await programmeOf(tx, input.params.programmeId);
    const { row, requestId, requestedBy } = await waiting(tx, context, programmeId);
    if (requestedBy !== context.membership.id) throw deps.refuse(409, caseMessages.notYours);
    await context.workflow.withdraw(requestId, 'changes_needed');
    await context.audit.record({
      action: 'grants.programme.case_withdrawn',
      entityId: programmeId,
      changes: { [CASE]: { before: row.id, after: row.id }, [REQUEST]: { after: requestId } },
    });
    return view(tx, context.membership, programmeId);
  }

  return {
    getProgrammeCase,
    listProgrammeCaseChoices,
    saveProgrammeCase,
    submitProgrammeCase,
    approveProgrammeCase,
    rejectProgrammeCase,
    withdrawProgrammeCase,
  };
}
