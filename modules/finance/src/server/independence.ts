// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who could still approve a run so that it can be released (#1138). The rule
// is the database's own (migration 0144, ADR 0043): for each payee, one of
// the run's approvers did not approve the payee's bank details, and none of
// them entered details the run pays. It is only tested at the release, so
// this says beforehand which payees would hold a run up and who could help.
// Nor could anybody whom the run pays, since nobody approves their own payment,
// or who may not decide requests, or does not hold the authority this one needs.

import type { PaymentRunItem, PaymentRunStatus } from '../contracts/index.ts';
import { financeDb, type FinanceContext, type FinanceDependencies, type Tx } from './context.ts';

type People = {
  'app.membership': { id: string; user_id: string };
  'party.person': { id: string; user_id: string | null };
};

/** The members of staff who are themselves among the payees. */
async function membersPaid(tx: Tx, payeeIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (payeeIds.length === 0) return new Set();
  const rows = await tx
    .$extendTables<People>()
    .selectFrom('party.person as p')
    .innerJoin('app.membership as m', 'm.user_id', 'p.user_id')
    .select('m.id')
    .where('p.id', 'in', [...new Set(payeeIds)])
    .execute();
  return new Set(rows.map(({ id }) => id));
}

/** A payee that holds a run up, and who could approve the run instead. */
export interface HeldUp {
  readonly payeePartyId: string;
  readonly payeeName: string;
  /** None where nobody with the duty to approve runs is apart from the payee's details. */
  readonly approvers: string[];
}

export async function heldUpBy(
  deps: Pick<FinanceDependencies, 'membersWith' | 'memberNames'>,
  tx: Tx,
  context: Pick<FinanceContext, 'workflow'>,
  run: {
    readonly id: string;
    readonly status: PaymentRunStatus;
    readonly createdBy: string;
    readonly items: readonly PaymentRunItem[];
    readonly approval: {
      readonly requestId: string;
      readonly approvals: number;
      readonly requiredApprovals: number;
    } | null;
  },
): Promise<HeldUp[]> {
  if (run.status !== 'draft' && run.status !== 'submitted' && run.status !== 'approved') return [];
  const db = financeDb(tx);
  const [versions, decided, members, deciders] = await Promise.all([
    db
      .selectFrom('finance.payment_run_item as i')
      .innerJoin('finance.bank_account_version as v', 'v.id', 'i.bank_account_version_id')
      .leftJoin('finance.bank_account_version_approval as l', 'l.version_id', 'v.id')
      .leftJoin('app.approval_decision as d', (join) =>
        join.onRef('d.request_id', '=', 'l.approval_request_id').on('d.outcome', '=', 'approve'),
      )
      .select(['i.payee_party_id', 'v.proposed_by', 'd.decided_by'])
      .where('i.run_id', '=', run.id)
      .execute(),
    run.approval === null
      ? []
      : db
          .selectFrom('app.approval_decision')
          .select('decided_by')
          .where('request_id', '=', run.approval.requestId)
          .where('outcome', '=', 'approve')
          .execute(),
    deps.membersWith(tx, 'finance.payment_runs.approve'),
    deps.membersWith(tx, 'platform.approvals.decide'),
  ]);
  const approved = new Set(decided.map((row) => row.decided_by));
  const entered = new Set(versions.map((row) => row.proposed_by));
  const paid = await membersPaid(
    tx,
    versions.map((row) => row.payee_party_id),
  );
  const able = members.filter(
    (id) =>
      deciders.includes(id) &&
      id !== run.createdBy &&
      !approved.has(id) &&
      !entered.has(id) &&
      !paid.has(id),
  );
  const couldApprove =
    run.approval === null
      ? able
      : await context.workflow.holdersAmong(run.approval.requestId, able);
  const last =
    run.approval !== null && run.approval.requiredApprovals - run.approval.approvals <= 1;
  const held = [...Map.groupBy(versions, (row) => row.payee_party_id)].flatMap(
    ([payeePartyId, rows]) => {
      const checked = new Set(rows.map((row) => row.decided_by));
      if ([...approved].some((id) => !checked.has(id))) return [];
      const others = couldApprove.filter((id) => !checked.has(id));
      // With approvals still to come from people who could help, there is nothing to say yet.
      if (run.status !== 'approved' && others.length > 0 && !last) return [];
      return [{ payeePartyId, others }];
    },
  );
  if (held.length === 0) return [];
  const names = await deps.memberNames(
    tx,
    held.flatMap(({ others }) => others),
  );
  return held.map(({ payeePartyId, others }) => ({
    payeePartyId,
    payeeName: run.items.find((item) => item.payeePartyId === payeePartyId)?.payeeName ?? '',
    approvers: others.map((id) => names.get(id) ?? 'a member with no name on record').toSorted(),
  }));
}
