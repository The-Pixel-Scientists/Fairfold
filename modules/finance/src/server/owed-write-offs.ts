// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Writing off what is still owed. One member asks and others approve; the
// money is written off in the last approver's own request (rule 9). While a
// write-off waits nothing can be received or chased, so what was approved
// is exactly what is left. The database refuses a write-off its approval
// request did not agree.

import type { rejectionReasons } from '@pixel-scientists/domain/workflow';

import {
  WRITE_OFF_STEP,
  WRITE_OFF_WORKFLOW,
  type OwedClose,
  type OwedDetail,
  type WriteOffStatus,
} from '../contracts/index.ts';
import {
  financeDb,
  type Args,
  type FinanceContext,
  type FinanceDependencies,
  type Tx,
} from './context.ts';
import type { OwedParams, owedRows } from './owed.ts';

type WriteOffParams = {
  readonly params: { readonly owedId: string; readonly writeOffId: string };
};

type Answer = (tx: Tx, context: FinanceContext, owedId: string) => Promise<OwedDetail>;

const actions = {
  applied: 'finance.owed.written_off',
  rejected: 'finance.owed.write_off_rejected',
  withdrawn: 'finance.owed.write_off_withdrawn',
} as const;

export function writeOffHandlers(
  deps: FinanceDependencies,
  rows: ReturnType<typeof owedRows>,
  answer: Answer,
) {
  /** The write-off of a locked debt, which must still be waiting. */
  async function waiting(tx: Tx, { owedId, writeOffId }: WriteOffParams['params']) {
    await rows.locked(tx, owedId);
    const row = await financeDb(tx)
      .selectFrom('finance.owed_write_off')
      .select(['id', 'reason', 'status', 'approval_request_id'])
      .where('id', '=', writeOffId)
      .where('owed_id', '=', owedId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.status !== 'requested') throw rows.refuse('owedWriteOffSettled');
    return row;
  }

  async function settle(
    tx: Tx,
    context: FinanceContext,
    { owedId, writeOffId }: WriteOffParams['params'],
    status: Exclude<WriteOffStatus, 'requested'>,
  ) {
    await financeDb(tx)
      .updateTable('finance.owed_write_off')
      // The database sets the time itself.
      .set({ status, settled_at: new Date(), settled_by: context.membership.id })
      .where('id', '=', writeOffId)
      .execute();
    await context.audit.record({
      action: actions[status],
      entityId: owedId,
      changes: {
        'finance.owed_write_off.id': { after: writeOffId },
        'finance.owed_write_off.status': { before: 'requested', after: status },
      },
    });
  }

  async function requestOwedWriteOff({
    tx,
    context,
    input,
  }: Args<OwedParams & { body: OwedClose }>): Promise<OwedDetail> {
    const { owedId } = input.params;
    const row = await rows.stillOwed(tx, owedId);
    const requestId = await context.workflow.request({
      definitionKey: WRITE_OFF_WORKFLOW,
      stepId: WRITE_OFF_STEP,
      subjectPartyId: row.payer_party_id,
    });
    const { id } = await financeDb(tx)
      .insertInto('finance.owed_write_off')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        owed_id: owedId,
        amount_minor: row.leftMinor,
        reason: input.body.reason,
        approval_request_id: requestId,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'finance.owed.write_off_requested',
      entityId: owedId,
      changes: {
        'finance.owed_write_off.id': { after: id },
        'finance.owed_write_off.amount_minor': { after: row.leftMinor },
      },
    });
    return answer(tx, context, owedId);
  }

  async function approveOwedWriteOff({
    tx,
    context,
    input,
  }: Args<WriteOffParams>): Promise<OwedDetail> {
    const { owedId } = input.params;
    const row = await waiting(tx, input.params);
    const decided = await context.workflow.decide(row.approval_request_id, { outcome: 'approve' });
    if (decided.status === 'approved') {
      await settle(tx, context, input.params, 'applied');
      await financeDb(tx)
        .updateTable('finance.owed')
        .set({
          status: 'written_off',
          close_reason: row.reason,
          closed_at: new Date(),
          closed_by: context.membership.id,
          updated_by: context.membership.id,
        })
        .where('id', '=', owedId)
        .execute();
    }
    return answer(tx, context, owedId);
  }

  async function rejectOwedWriteOff({
    tx,
    context,
    input,
  }: Args<
    WriteOffParams & { body: { reasonCode: (typeof rejectionReasons)[number] } }
  >): Promise<OwedDetail> {
    const row = await waiting(tx, input.params);
    await context.workflow.decide(row.approval_request_id, {
      outcome: 'reject',
      reasonCode: input.body.reasonCode,
    });
    await settle(tx, context, input.params, 'rejected');
    return answer(tx, context, input.params.owedId);
  }

  async function withdrawOwedWriteOff({
    tx,
    context,
    input,
  }: Args<WriteOffParams>): Promise<OwedDetail> {
    const row = await waiting(tx, input.params);
    await context.workflow.withdraw(row.approval_request_id, 'no_longer_needed');
    await settle(tx, context, input.params, 'withdrawn');
    return answer(tx, context, input.params.owedId);
  }

  return { requestOwedWriteOff, approveOwedWriteOff, rejectOwedWriteOff, withdrawOwedWriteOff };
}
