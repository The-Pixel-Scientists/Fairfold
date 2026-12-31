// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' side of the approval engine (ADR 0038): where each request
// stands, read through Payments' own link tables, and what the platform
// needs to reach a request's subject. Payments' routes cover the whole
// organisation, so a member reaches every linked request.

import type { ApprovalSummary } from '../contracts/index.ts';
import {
  BANK_DETAILS_STEP,
  PAYMENT_RUN_STEP,
  WRITE_OFF_STEP,
  bankDetailsWorkflow,
  paymentRunWorkflow,
  writeOffWorkflow,
} from '../contracts/index.ts';
import { financeDb, type FinanceContext, type Tx } from './context.ts';

const STEP_PERMISSION = {
  [BANK_DETAILS_STEP]: 'finance.bank_details.approve',
  [PAYMENT_RUN_STEP]: 'finance.payment_runs.approve',
  [WRITE_OFF_STEP]: 'finance.write_offs.approve',
} as const;

/** Where each of `requestIds` stands, and whether `member` may decide it now. */
export async function approvalSummaries(
  tx: Tx,
  member: FinanceContext['membership'],
  step: keyof typeof STEP_PERMISSION,
  requestIds: readonly string[],
): Promise<Map<string, ApprovalSummary>> {
  const found = new Map<string, ApprovalSummary>();
  if (requestIds.length === 0) return found;
  const db = financeDb(tx);
  const requests = await db
    .selectFrom('app.approval_request')
    .select(['id', 'status', 'requested_by', 'required_approvals'])
    .where('id', 'in', [...requestIds])
    .execute();
  const decisions = await db
    .selectFrom('app.approval_decision')
    .select(['request_id', 'decided_by', 'outcome'])
    .where('request_id', 'in', [...requestIds])
    .execute();
  const mayDecide =
    member.permissions.has('platform.approvals.decide') &&
    member.permissions.has(STEP_PERMISSION[step]);
  for (const request of requests) {
    const own = decisions.filter((decision) => decision.request_id === request.id);
    const approvers = new Set(
      own
        .filter((d) => d.outcome === 'approve' && d.decided_by !== request.requested_by)
        .map((d) => d.decided_by),
    );
    found.set(request.id, {
      requestId: request.id,
      status: request.status,
      approvals: approvers.size,
      requiredApprovals: request.required_approvals,
      canDecide:
        mayDecide &&
        request.status === 'pending' &&
        request.requested_by !== member.id &&
        !own.some((decision) => decision.decided_by === member.id),
    });
  }
  return found;
}

/** The caller, from the session, as the platform names it. */
interface Reader {
  readonly userId: string;
  readonly membershipId: string;
}

/**
 * The workflows Payments ships, for the platform's list of approval
 * kinds. Each reaches a request's subject through its link table alone.
 */
export const financeApprovalKinds = [
  {
    definition: bankDetailsWorkflow,
    decidedInTool: true,
    subjects: {
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await financeDb(tx)
          .selectFrom('finance.bank_account_version_approval')
          .select(['approval_request_id', 'version_id'])
          .where('approval_request_id', 'in', [...requestIds])
          .execute();
        return new Map(rows.map((row) => [row.approval_request_id, row.version_id]));
      },
      async partyId(tx: Tx, subjectId: string) {
        const row = await financeDb(tx)
          .selectFrom('finance.bank_account_version')
          .select('payee_party_id')
          .where('id', '=', subjectId)
          .executeTakeFirst();
        return row?.payee_party_id ?? null;
      },
    },
  },
  {
    definition: paymentRunWorkflow,
    decidedInTool: true,
    subjects: {
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await financeDb(tx)
          .selectFrom('finance.payment_run_approval')
          .select(['approval_request_id', 'payment_run_id'])
          .where('approval_request_id', 'in', [...requestIds])
          .execute();
        return new Map(rows.map((row) => [row.approval_request_id, row.payment_run_id]));
      },
      async pays(tx: Tx, runId: string, partyId: string) {
        const row = await financeDb(tx)
          .selectFrom('finance.payment_run_item as i')
          .innerJoin('finance.payment_request as r', 'r.id', 'i.request_id')
          .select('r.id')
          .where('i.run_id', '=', runId)
          .where('r.payee_party_id', '=', partyId)
          .limit(1)
          .executeTakeFirst();
        return row !== undefined;
      },
    },
  },
  {
    definition: writeOffWorkflow,
    decidedInTool: true,
    subjects: {
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await financeDb(tx)
          .selectFrom('finance.owed_write_off')
          .select(['approval_request_id', 'owed_id'])
          .where('approval_request_id', 'in', [...requestIds])
          .execute();
        return new Map(rows.map((row) => [row.approval_request_id, row.owed_id]));
      },
      async partyId(tx: Tx, subjectId: string) {
        const row = await financeDb(tx)
          .selectFrom('finance.owed')
          .select('payer_party_id')
          .where('id', '=', subjectId)
          .executeTakeFirst();
        return row?.payer_party_id ?? null;
      },
    },
  },
] as const;
