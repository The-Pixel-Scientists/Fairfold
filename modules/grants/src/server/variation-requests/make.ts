// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Making the change an accepted ask proposes (ADR 0097). A report's due date
// and money between budget lines change at once, as they do when a member
// changes them on the grant. New dates and a new award are asked for as a
// variation, which somebody else approves (ADR 0038). Each way answers what
// it wrote, for the ask to keep. The caller has locked the application.

import {
  sameBudgetLine,
  variationRequestMessages,
  type BudgetLine,
  type BudgetMove,
  type VariationInput,
  type VariationRequestKind,
} from '../../contracts/index.ts';
import type { AwardContext, ScheduleFunctions } from '../award/handlers.ts';
import { currentAward } from '../award/tables.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { dateChanges } from '../terms/changes.ts';

export interface ChangeDependencies extends Pick<GrantsDependencies, 'notFound' | 'refuse'> {
  readonly schedule: Pick<ScheduleFunctions, 'readPayments' | 'readBudget' | 'writeBudget'>;
  /** Asks for a change of the award or its payments, and answers the variation's id. */
  askForVariation(
    tx: Tx,
    context: AwardContext,
    applicationId: string,
    awardNow: number,
    input: VariationInput,
  ): Promise<string>;
}

export interface Proposal {
  readonly kind: VariationRequestKind;
  readonly reportId: string | null;
  readonly dueOn: string | null;
  readonly endsOn: string | null;
  readonly awardMinor: number | null;
  readonly moves: readonly BudgetMove[];
}

/** The columns of the ask that keep the change made. */
export type Made =
  | { readonly variation_id: string }
  | { readonly report_date_change_id: string }
  | { readonly made: true };

const agreedOn = (line: BudgetLine) => line.contractedMinor ?? line.plannedMinor;

const withAgreed = (line: BudgetLine, amountMinor: number): BudgetLine =>
  line.contractedMinor === null
    ? { ...line, plannedMinor: amountMinor }
    : { ...line, contractedMinor: amountMinor };

/** The budget after each move in turn, or why one cannot be made. */
export function moveMoney(
  lines: readonly BudgetLine[],
  moves: readonly BudgetMove[],
): BudgetLine[] | 'gone' | 'short' {
  let now = [...lines];
  for (const { from, to, amountMinor } of moves) {
    const source = now.find((line) => sameBudgetLine(line, from));
    const target = now.find((line) => sameBudgetLine(line, to));
    if (source === undefined || target === undefined) return 'gone';
    if (agreedOn(source) - (source.actualMinor ?? 0) < amountMinor) return 'short';
    now = now.map((line) =>
      line === source
        ? withAgreed(line, agreedOn(line) - amountMinor)
        : line === target
          ? withAgreed(line, agreedOn(line) + amountMinor)
          : line,
    );
  }
  return now;
}

export function changeMaker(deps: ChangeDependencies) {
  const { askForNewDates, moveReport } = dateChanges(deps);

  async function moveBudget(
    tx: Tx,
    context: AwardContext,
    applicationId: string,
    moves: readonly BudgetMove[],
  ): Promise<void> {
    const { lines } = await deps.schedule.readBudget(tx, applicationId);
    const after = moveMoney(lines, moves);
    if (after === 'gone') throw deps.refuse(409, variationRequestMessages.lineGone);
    if (after === 'short') throw deps.refuse(409, variationRequestMessages.lineShort);
    await deps.schedule.writeBudget(
      tx,
      context,
      applicationId,
      after.map(({ category, year, quarter, plannedMinor, contractedMinor, actualMinor }) => ({
        category,
        year,
        quarter,
        plannedMinor,
        contractedMinor,
        actualMinor,
      })),
    );
  }

  /** Asks for a different award over the payments as they are planned now. */
  async function askForAward(
    tx: Tx,
    context: AwardContext,
    applicationId: string,
    awardMinor: number,
    reason: string,
  ): Promise<string> {
    const now = (await currentAward(tx, applicationId)).awardMinor;
    if (now === null) throw deps.refuse(409, variationRequestMessages.notOpen);
    if (now === awardMinor) throw deps.refuse(409, variationRequestMessages.sameAward);
    const { payments, totals } = await deps.schedule.readPayments(tx, applicationId);
    if (totals.scheduledMinor > awardMinor) {
      throw deps.refuse(409, variationRequestMessages.paymentsOverAward);
    }
    return deps.askForVariation(tx, context, applicationId, now, {
      kind: 'change',
      reason,
      awardMinor,
      payments: payments.map(({ id, dueOn, amountMinor, basis, condition, paidOn }) => ({
        id,
        dueOn,
        amountMinor,
        basis,
        condition,
        paidOn,
      })),
    });
  }

  /** Makes the change, for `reason`, or refuses one that says too little to make. */
  return async function make(
    tx: Tx,
    context: AwardContext,
    applicationId: string,
    proposal: Proposal,
    reason: string,
  ): Promise<Made> {
    const { kind, reportId, dueOn, endsOn, awardMinor, moves } = proposal;
    if (kind === 'report' && reportId !== null && dueOn !== null) {
      const { changeId } = await moveReport(tx, context, {
        applicationId,
        reportId,
        dueOn,
        reason,
      });
      return { report_date_change_id: changeId };
    }
    if (kind === 'time' && endsOn !== null) {
      const { variationId } = await askForNewDates(tx, context, {
        applicationId,
        startsOn: null,
        endsOn,
        reason,
      });
      return { variation_id: variationId };
    }
    if (kind === 'amount' && awardMinor !== null) {
      return { variation_id: await askForAward(tx, context, applicationId, awardMinor, reason) };
    }
    if (kind === 'budget' && moves.length > 0) {
      await moveBudget(tx, context, applicationId, moves);
      return { made: true };
    }
    throw deps.refuse(409, variationRequestMessages.nothingToMake);
  };
}
