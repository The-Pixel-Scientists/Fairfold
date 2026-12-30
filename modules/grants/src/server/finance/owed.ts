// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money owed back on a grant, as Payments uses it (ADR 0073). Payments
// keeps what is owed and what comes in; the grant keeps its repayments, as
// it does for one recorded on its own page. Both are written in the one
// transaction, so they never disagree. A repayment made here is voided only
// from Payments.

import { funderDays } from '@pixel-scientists/db';

import type { GrantsContext, GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { submittedApplication } from '../notes/application.ts';
import { awardDb } from '../award/tables.ts';
import { awardFunding, type AwardFunding } from './funding.ts';

export interface OwedGrant {
  readonly id: string;
  /** The programme it was awarded from. */
  readonly title: string;
  /** The day the applicant was told, or null where they have not been. */
  readonly awardedOn: string | null;
}

export interface RepayableGrant extends OwedGrant {
  readonly currency: string;
  readonly paidMinor: number;
  /** What has come back on it already. */
  readonly repaidMinor: number;
}

type NamedTables = {
  'grants.application': { id: string; round_id: string };
  'grants.round': { id: string; programme_id: string };
  'grants.programme': { id: string; title: string };
  'grants.decision': { application_id: string; released_at: Date | null };
};

const total = (award: AwardFunding, state: 'spent' | 'returned') =>
  award.flows.reduce((sum, flow) => (flow.state === state ? sum + flow.amountMinor : sum), 0);

const repayable = (award: AwardFunding): RepayableGrant => ({
  id: award.id,
  title: award.programme.title,
  awardedOn: award.awardedOn,
  currency: award.currency,
  paidMinor: total(award, 'spent'),
  repaidMinor: total(award, 'returned'),
});

export const grantsOwed = {
  /** The payer's released awards that something was paid on, newest first. */
  async ofPayer(
    tx: Tx,
    payments: GrantsDependencies['payments'],
    payerPartyId: string,
  ): Promise<readonly RepayableGrant[]> {
    const awards = await awardFunding(tx, payments, { payeeId: payerPartyId });
    return awards
      .map(repayable)
      .filter((grant) => grant.paidMinor > 0)
      .toReversed();
  },

  /** One released award that something was paid on, with who it was paid to. */
  async one(
    tx: Tx,
    payments: GrantsDependencies['payments'],
    grantId: string,
  ): Promise<(RepayableGrant & { readonly payerId: string }) | null> {
    const [award] = await awardFunding(tx, payments, { id: grantId });
    if (award === undefined) return null;
    const grant = repayable(award);
    return grant.paidMinor > 0 ? { ...grant, payerId: award.payeeId } : null;
  },

  /** Each of `ids` that is a grant of the tenant. */
  async named(tx: Tx, ids: readonly string[]): Promise<ReadonlyMap<string, OwedGrant>> {
    if (ids.length === 0) return new Map();
    const rows = await tx
      .$extendTables<NamedTables>()
      .selectFrom('grants.application as a')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .leftJoin('grants.decision as d', 'd.application_id', 'a.id')
      .select(['a.id', 'p.title', 'd.released_at'])
      .where('a.id', 'in', [...ids])
      .execute();
    const dayOf = await funderDays(tx);
    return new Map(
      rows.map((row) => [
        row.id,
        {
          id: row.id,
          title: row.title,
          awardedOn: row.released_at === null ? null : dayOf(row.released_at),
        },
      ]),
    );
  },

  /**
   * Records a repayment on the grant, or answers that more would come back
   * than was paid. The application's row is locked, as every change to an
   * award locks it.
   */
  async repaid(
    tx: Tx,
    payments: GrantsDependencies['payments'],
    context: Pick<GrantsContext, 'audit' | 'membership'>,
    repayment: {
      readonly grantId: string;
      readonly amountMinor: number;
      readonly receivedOn: string;
      readonly reference: string | null;
    },
  ): Promise<{ readonly id: string } | 'over'> {
    const { grantId, amountMinor, receivedOn, reference } = repayment;
    await submittedApplication(tx, grantId, { lock: true });
    const [award] = await awardFunding(tx, payments, { id: grantId });
    if (award === undefined) return 'over';
    const { paidMinor, repaidMinor } = repayable(award);
    if (repaidMinor + amountMinor > paidMinor) return 'over';
    const { id } = await awardDb(tx)
      .insertInto('grants.repayment')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: grantId,
        amount_minor: amountMinor,
        received_on: receivedOn,
        reference,
        note: '',
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.application.repayment_recorded',
      entityId: grantId,
      changes: {
        'grants.repayment.id': { after: id },
        'grants.repayment.amount_minor': { after: amountMinor },
      },
    });
    return { id };
  },

  /** Voids a repayment recorded that way. One voided already is left alone. */
  async unpaid(
    tx: Tx,
    context: Pick<GrantsContext, 'audit' | 'membership'>,
    repaymentId: string,
  ): Promise<void> {
    const row = await awardDb(tx)
      .updateTable('grants.repayment')
      .set({ status: 'voided', voided_by: context.membership.id })
      .where('id', '=', repaymentId)
      .where('status', '=', 'recorded')
      .returning('application_id')
      .executeTakeFirst();
    if (row === undefined) return;
    await context.audit.record({
      action: 'grants.application.repayment_voided',
      entityId: row.application_id,
      changes: {
        'grants.repayment.id': { after: repaymentId },
        'grants.repayment.status': { before: 'recorded', after: 'voided' },
      },
    });
  },
};
