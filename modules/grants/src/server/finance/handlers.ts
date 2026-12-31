// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A submitted application's project budget and payment schedule, and the
// funder's commitment schedule (v0.3.0), matched with their contracts in
// apps/api/src/modules.ts. A budget is replaced whole and a schedule is given
// whole, in one transaction with the application row locked, so two saves
// run one after the other. The audit records what each line that changed said
// before and after (#1071).
//
// An instalment keeps its id from one save to the next (migration 0146), so
// it can be sent to Payments to be paid (ADR 0052). Grants reaches Payments
// only through the contract the platform passes in: it asks, cancels and
// reads where its requests stand, and never reads a finance table. A sent
// instalment's paid date is the one Payments recorded.

import { changedLines } from '../changed-lines.ts';
import { applicationCurrency } from '../currency.ts';
import type {
  SubmissionCountries,
  SubmissionCountriesInput,
  Budget,
  BudgetInput,
  Payment,
  PaymentBasis,
  PaymentSchedule,
  PaymentsInput,
  SentStatus,
} from '../../contracts/index.ts';
import {
  endedUnderspend,
  awardMessages,
  financeMessages,
  noRateMessage,
  paymentsInputSchema,
} from '../../contracts/index.ts';
import {
  agreementState,
  currentAward,
  isClosed,
  paymentHold,
  openConditions,
  paymentsWithConditions,
} from '../award/tables.ts';
import { unsignedBy } from '../award/signatures.ts';
import { withdrawnOffers } from '../award/status.ts';
import { tellingSigners, type SignerDependencies } from '../award/signers.ts';
import { submittedApplication } from '../notes/application.ts';
import type { NoteContext } from '../notes/context.ts';
import { keepOriginal, originalTerms } from '../terms/original.ts';
import type { Args, GrantsDependencies, SentPaymentState } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { readCountries, replaceCountries } from './countries.ts';
import { financeDb, minor } from './tables.ts';
import { funderToday } from '@pixel-scientists/db';
import { isEnteredDay } from '@pixel-scientists/domain/platform';

type Submission = { params: { submissionId: string } };
type Instalment = { params: { submissionId: string; paymentId: string } };

/**
 * When a grant's budget or its payment schedule last changed, whichever line
 * it was (ADR 0089). With nothing in it, that is when the application was
 * begun, so the first save of one is checked too. Null for no such grant.
 */
async function lastChanged(
  tx: Tx,
  table: 'grants.budget_line' | 'grants.payment',
  applicationId: string,
): Promise<Date | null> {
  const db = financeDb(tx);
  const line = await db
    .selectFrom(table)
    .select('updated_at')
    .where('application_id', '=', applicationId)
    .orderBy('updated_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (line !== undefined) return line.updated_at;
  const application = await db
    .selectFrom('grants.application')
    .select('created_at')
    .where('id', '=', applicationId)
    .executeTakeFirst();
  return application?.created_at ?? null;
}

/** The same, for the save about to be made: the application is held first, as the save holds it. */
export const moneyChange =
  (table: 'grants.budget_line' | 'grants.payment') =>
  async (tx: Tx, { submissionId = '' }: Readonly<Record<string, string>>): Promise<Date | null> =>
    (await submittedApplication(tx, submissionId, { lock: true })) === undefined
      ? null
      : lastChanged(tx, table, submissionId);

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** The countries in one pair of lists and not the other, each named with its list. */
function countriesOnlyIn(these: SubmissionCountries, those: SubmissionCountries): string[] {
  return (['work', 'benefit'] as const).flatMap((role) =>
    these[role].filter((code) => !those[role].includes(code)).map((code) => `${role} ${code}`),
  );
}
/** Refuses an instalment said to be paid on a day still to come, naming each one's box. */
export async function refuseFuturePaid(
  deps: Pick<GrantsDependencies, 'refuse'>,
  tx: Tx,
  payments: readonly { readonly paidOn: string | null }[],
): Promise<void> {
  const today = await funderToday(tx);
  const early = payments.flatMap(({ paidOn }, index) =>
    paidOn !== null && paidOn > today
      ? [{ field: `body.payments.${String(index)}.paidOn`, message: financeMessages.paidInFuture }]
      : [],
  );
  if (early.length > 0) throw deps.refuse(400, financeMessages.paidInFuture, early);
}

/**
 * Refuses a day typed in the wrong century, naming each one's box. Only a new
 * instalment's days and the days somebody changed are held to it: a row sent
 * back as it stands restates what is stored, which may be older than the check.
 */
export function refuseStrayDays(
  deps: Pick<GrantsDependencies, 'refuse'>,
  payments: readonly {
    readonly id?: string | undefined;
    readonly dueOn: string;
    readonly paidOn: string | null;
  }[],
  stored: readonly {
    readonly id: string;
    readonly dueOn: string;
    readonly paidOn: string | null;
  }[],
): void {
  const current = new Map(stored.map((payment) => [payment.id, payment]));
  const stray = payments.flatMap(({ id, dueOn, paidOn }, index) => {
    const was = id === undefined ? undefined : current.get(id);
    const at = (box: string) => `body.payments.${String(index)}.${box}`;
    return [
      ...(dueOn !== was?.dueOn && !isEnteredDay(dueOn)
        ? [{ field: at('dueOn'), message: financeMessages.dueOn }]
        : []),
      ...(paidOn !== null && paidOn !== (was?.paidOn ?? null) && !isEnteredDay(paidOn)
        ? [{ field: at('paidOn'), message: financeMessages.paidOn }]
        : []),
    ];
  });
  const [first] = stray;
  if (first !== undefined) throw deps.refuse(400, first.message, stray);
}

/**
 * Refuses a paid date given by hand while Payments is on, naming each one's
 * box: the date comes from the run that paid it (ADR 0052, #1073). Money paid
 * before Payments was switched on is still recorded by hand, and a date
 * already stored may be sent back or taken away.
 */
export async function refusePaidByHand(
  deps: Pick<GrantsDependencies, 'refuse' | 'payments'>,
  tx: Tx,
  payments: readonly { readonly id?: string | undefined; readonly paidOn: string | null }[],
  stored: readonly Pick<Payment, 'id' | 'paidOn' | 'sent'>[],
): Promise<void> {
  const since = (await deps.payments?.since(tx)) ?? null;
  if (since === null) return;
  const current = new Map(stored.map((payment) => [payment.id, payment]));
  const byHand = payments.flatMap(({ id, paidOn }, index) => {
    const was = id === undefined ? undefined : current.get(id);
    // A sent instalment's paid date is not read.
    if (paidOn === null || paidOn < since || paidOn === was?.paidOn || (was?.sent ?? null) !== null)
      return [];
    const field = `body.payments.${String(index)}.paidOn`;
    return [{ field, message: financeMessages.paidByPayments }];
  });
  if (byHand.length > 0) throw deps.refuse(400, financeMessages.paidByPayments, byHand);
}

export function financeHandlers(
  deps: Pick<GrantsDependencies, 'notFound' | 'refuse' | 'payments'> & SignerDependencies,
) {
  /** Where the sent instalments among `ids` stand in Payments; none where the server has no Payments. */
  const sentStatus = (state: SentPaymentState | undefined): SentStatus =>
    state?.status ?? (deps.payments === undefined ? 'waiting' : 'cancelled');
  const statesOf = async (tx: Tx, ids: readonly string[]) =>
    ids.length === 0 || deps.payments === undefined
      ? new Map<string, SentPaymentState>()
      : deps.payments.states(tx, ids);

  async function readBudget(tx: Tx, applicationId: string): Promise<Budget> {
    const rows = await financeDb(tx)
      .selectFrom('grants.budget_line')
      .select([
        'id',
        'category',
        'year',
        'quarter',
        'planned_minor',
        'contracted_minor',
        'actual_minor',
      ])
      .where('application_id', '=', applicationId)
      .orderBy('position')
      .execute();
    const lines = rows.map((row) => ({
      id: row.id,
      category: row.category,
      year: row.year,
      quarter: row.quarter,
      plannedMinor: Number(row.planned_minor),
      contractedMinor: minor(row.contracted_minor),
      actualMinor: minor(row.actual_minor),
    }));
    return {
      currency: await applicationCurrency(tx, applicationId),
      lines,
      totals: {
        plannedMinor: sum(lines.map((line) => line.plannedMinor)),
        contractedMinor: sum(lines.map((line) => line.contractedMinor ?? 0)),
        actualMinor: sum(lines.map((line) => line.actualMinor ?? 0)),
        underspendMinor: endedUnderspend(
          lines.map((line) => ({
            year: line.year,
            quarter: line.quarter,
            committedMinor: line.contractedMinor ?? line.plannedMinor,
            actualMinor: line.actualMinor,
          })),
          await funderToday(tx),
        ),
      },
      updatedAt: (await lastChanged(tx, 'grants.budget_line', applicationId))?.toISOString(),
    };
  }

  /** The award the application holds now: its last variation applied, or its decision. */
  const award = async (tx: Tx, applicationId: string) =>
    (await currentAward(tx, applicationId)).awardMinor;

  async function readPayments(tx: Tx, applicationId: string): Promise<PaymentSchedule> {
    const rows = await financeDb(tx)
      .selectFrom('grants.payment')
      .select((eb) => [
        'id',
        eb.cast<string>('due_on', 'text').as('due_on'),
        'amount_minor',
        'basis',
        'condition',
        eb.cast<string | null>('paid_on', 'text').as('paid_on'),
        'requested_at',
      ])
      .where('application_id', '=', applicationId)
      .orderBy('position')
      .execute();
    const states = await statesOf(
      tx,
      rows.filter((row) => row.requested_at !== null).map((row) => row.id),
    );
    const [{ awardMinor, released }, closed, agreement, open, takenBack] = await Promise.all([
      currentAward(tx, applicationId),
      isClosed(tx, applicationId),
      agreementState(tx, applicationId),
      openConditions(tx, applicationId),
      withdrawnOffers(tx, [applicationId]),
    ]);
    const heldBy = (id: string): Payment['held'] => {
      if (takenBack.has(applicationId)) return 'withdrawn';
      if (!released) return 'release';
      if (agreement !== null && agreement !== 'accepted') return 'agreement';
      return open.whole || open.payments.has(id) ? 'conditions' : null;
    };
    const payments = rows.map((row) => {
      const state = states.get(row.id);
      const waiting = row.requested_at === null && row.paid_on === null;
      return {
        id: row.id,
        dueOn: row.due_on,
        amountMinor: Number(row.amount_minor),
        basis: row.basis,
        condition: row.condition,
        paidOn: row.requested_at === null ? row.paid_on : (state?.paidOn ?? null),
        sent:
          row.requested_at === null
            ? null
            : {
                // No request left in Payments means Payments cancelled it.
                status: sentStatus(state),
                at: row.requested_at.toISOString(),
                cameBackOn: state?.cameBackOn ?? null,
              },
        held: waiting && !closed ? heldBy(row.id) : null,
      };
    });
    const scheduledMinor = sum(payments.map((payment) => payment.amountMinor));
    const currency = await applicationCurrency(tx, applicationId);
    // Payments another system made before Fairfold (#215) count as paid.
    const earlier = await financeDb(tx)
      .selectFrom('grants.history_payment')
      .select('amount_minor')
      .where('application_id', '=', applicationId)
      .where('currency', '=', currency)
      .execute();
    return {
      currency,
      awardMinor,
      paymentsOn: (await deps.payments?.on(tx)) ?? false,
      paymentsSince: (await deps.payments?.since(tx)) ?? null,
      changes: closed ? 'never' : agreement === 'accepted' ? 'by_variation' : 'directly',
      unsignedBy: await unsignedBy(tx, applicationId),
      payments,
      totals: {
        scheduledMinor,
        paidMinor:
          sum(payments.filter((payment) => payment.paidOn !== null).map((p) => p.amountMinor)) +
          sum(earlier.map((row) => Number(row.amount_minor))),
        unscheduledMinor: awardMinor === null ? null : awardMinor - scheduledMinor,
      },
      updatedAt: (await lastChanged(tx, 'grants.payment', applicationId))?.toISOString(),
    };
  }

  async function getBudget({ tx, input }: Args<Submission>): Promise<Budget> {
    const { submissionId } = input.params;
    if ((await submittedApplication(tx, submissionId)) === undefined) throw deps.notFound();
    return readBudget(tx, submissionId);
  }

  async function setBudget({
    tx,
    context,
    input,
  }: Args<Submission & { body: BudgetInput }>): Promise<Budget> {
    const { submissionId } = input.params;
    if ((await submittedApplication(tx, submissionId, { lock: true })) === undefined) {
      throw deps.notFound();
    }
    return writeBudget(tx, context, submissionId, input.body.lines);
  }

  /** Gives an application its whole budget. The caller has locked the application. */
  async function writeBudget(
    tx: Tx,
    context: Pick<Args<unknown>['context'], 'audit' | 'membership'>,
    submissionId: string,
    lines: BudgetInput['lines'],
  ): Promise<Budget> {
    // A budget is replaced whole, so what was first agreed is written down before it goes.
    await keepOriginal(tx, context, submissionId, null);
    const db = financeDb(tx);
    const before = await readBudget(tx, submissionId);
    await db.deleteFrom('grants.budget_line').where('application_id', '=', submissionId).execute();
    if (lines.length > 0) {
      await db
        .insertInto('grants.budget_line')
        .values((eb) =>
          lines.map((line, index) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            application_id: submissionId,
            category: line.category,
            year: line.year,
            quarter: line.quarter,
            planned_minor: line.plannedMinor,
            contracted_minor: line.contractedMinor,
            actual_minor: line.actualMinor,
            position: index + 1,
            created_by: context.membership.id,
          })),
        )
        .execute();
    }
    const after = await readBudget(tx, submissionId);
    const shape = (budget: Budget) =>
      JSON.stringify(budget.lines, (key, value: unknown) => (key === 'id' ? undefined : value));
    if (shape(before) !== shape(after)) {
      const events = changedLines({
        before: before.lines,
        after: after.lines,
        // A budget is replaced whole, so its lines keep no ids; each is one category and quarter.
        keyOf: (line) => JSON.stringify([line.category, line.year, line.quarter]),
        count: 'grants.budget_line.id',
        names: {
          'grants.budget_line.category': (line) => line.category,
          'grants.budget_line.year': (line) => line.year,
          'grants.budget_line.quarter': (line) => line.quarter,
        },
        columns: {
          'grants.budget_line.planned_minor': (line) => line.plannedMinor,
          'grants.budget_line.contracted_minor': (line) => line.contractedMinor,
          'grants.budget_line.actual_minor': (line) => line.actualMinor,
        },
      });
      for (const changes of events) {
        await context.audit.record({
          action: 'grants.application.budget_changed',
          entityId: submissionId,
          changes,
        });
      }
    }
    return after;
  }

  async function getPayments({ tx, input }: Args<Submission>): Promise<PaymentSchedule> {
    const { submissionId } = input.params;
    if ((await submittedApplication(tx, submissionId)) === undefined) throw deps.notFound();
    return readPayments(tx, submissionId);
  }

  async function setPayments({
    tx,
    context,
    input,
  }: Args<Submission & { body: PaymentsInput }> & {
    readonly context: Pick<NoteContext, 'requestId' | 'audit'>;
  }): Promise<PaymentSchedule> {
    const { submissionId } = input.params;
    if ((await submittedApplication(tx, submissionId, { lock: true })) === undefined) {
      throw deps.notFound();
    }
    if (await isClosed(tx, submissionId)) throw deps.refuse(409, awardMessages.closed);
    // Once the grantee has agreed to it, the schedule changes through a variation.
    if ((await agreementState(tx, submissionId)) === 'accepted') {
      throw deps.refuse(409, awardMessages.agreedUseVariation);
    }
    // The route has parsed the body already; this fills in the defaults for the type.
    const { payments } = paymentsInputSchema.parse(input.body);
    const stored = (await readPayments(tx, submissionId)).payments;
    refuseStrayDays(deps, payments, stored);
    await refuseFuturePaid(deps, tx, payments);
    await refusePaidByHand(deps, tx, payments, stored);
    const original = await originalTerms(tx, submissionId);
    if (original !== null) await keepOriginal(tx, context, submissionId, null);
    const awardMinor = await award(tx, submissionId);
    const saved = await tellingSigners(tx, deps, context, submissionId, () =>
      writeSchedule(tx, context, submissionId, payments, awardMinor),
    );
    // With no agreement, the schedule the first payment was made under is the one first agreed.
    if (original === null && saved.payments.some((payment) => payment.paidOn !== null)) {
      await keepOriginal(tx, context, submissionId, 'payment', { asTheyStand: true });
    }
    return saved;
  }

  /**
   * Gives an award's whole schedule against `awardMinor`, with the
   * application locked: as staff give it, or as an applied variation leaves
   * it. Sent instalments keep everything but their place.
   */
  async function writeSchedule(
    tx: Tx,
    context: Args<unknown>['context'],
    submissionId: string,
    payments: readonly {
      id?: string | undefined;
      dueOn: string;
      amountMinor: number;
      basis: PaymentBasis;
      condition: string;
      paidOn: string | null;
    }[],
    awardMinor: number | null,
  ): Promise<PaymentSchedule> {
    if (awardMinor === null && payments.length > 0) {
      throw deps.refuse(409, financeMessages.notAwarded);
    }
    if (awardMinor !== null && sum(payments.map((p) => p.amountMinor)) > awardMinor) {
      throw deps.refuse(409, financeMessages.overAward);
    }
    const db = financeDb(tx);
    const before = await readPayments(tx, submissionId);
    const current = new Map(before.payments.map((payment) => [payment.id, payment]));
    const kept = new Set<string>();
    for (const payment of payments) {
      if (payment.id === undefined) continue;
      const was = current.get(payment.id);
      if (was === undefined || kept.has(payment.id)) {
        throw deps.refuse(409, financeMessages.instalmentGone);
      }
      kept.add(payment.id);
      const same =
        was.dueOn === payment.dueOn &&
        was.amountMinor === payment.amountMinor &&
        was.basis === payment.basis &&
        was.condition === payment.condition;
      // A sent instalment's paid date is Payments' to give, so the one sent back is not read.
      if (was.sent !== null && !same) throw deps.refuse(409, financeMessages.sentFixed);
    }
    const removed = before.payments.filter((payment) => !kept.has(payment.id));
    if (removed.some((payment) => payment.sent !== null)) {
      throw deps.refuse(409, financeMessages.sentFixed);
    }
    const held = await paymentsWithConditions(tx, submissionId);
    if (removed.some((payment) => held.has(payment.id))) {
      throw deps.refuse(409, awardMessages.paymentHasConditions);
    }
    if (removed.length > 0) {
      await db
        .deleteFrom('grants.payment')
        .where('application_id', '=', submissionId)
        .where(
          'id',
          'in',
          removed.map((payment) => payment.id),
        )
        .execute();
    }
    // The order is checked when the transaction ends, so instalments may swap places.
    for (const [index, payment] of payments.entries()) {
      if (payment.id === undefined) continue;
      const sent = current.get(payment.id)?.sent !== null;
      await db
        .updateTable('grants.payment')
        .set(
          sent
            ? { position: index + 1 }
            : {
                due_on: payment.dueOn,
                amount_minor: payment.amountMinor,
                basis: payment.basis,
                condition: payment.condition,
                paid_on: payment.paidOn,
                position: index + 1,
              },
        )
        .where('id', '=', payment.id)
        .where('application_id', '=', submissionId)
        .execute();
    }
    const added = payments
      .map((payment, index) => ({ payment, position: index + 1 }))
      .filter(({ payment }) => payment.id === undefined);
    if (added.length > 0) {
      await db
        .insertInto('grants.payment')
        .values((eb) =>
          added.map(({ payment, position }) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            application_id: submissionId,
            due_on: payment.dueOn,
            amount_minor: payment.amountMinor,
            basis: payment.basis,
            condition: payment.condition,
            paid_on: payment.paidOn,
            position,
            created_by: context.membership.id,
          })),
        )
        .execute();
    }
    const after = await readPayments(tx, submissionId);
    const shape = (schedule: PaymentSchedule) =>
      JSON.stringify(schedule.payments, (key, value: unknown) =>
        key === 'id' || key === 'sent' ? undefined : value,
      );
    if (shape(before) !== shape(after)) {
      const events = changedLines({
        before: before.payments,
        after: after.payments,
        keyOf: (line) => line.id,
        count: 'grants.payment.id',
        names: { 'grants.payment.due_on': (line) => line.dueOn },
        columns: {
          'grants.payment.amount_minor': (line) => line.amountMinor,
          'grants.payment.basis': (line) => line.basis,
          'grants.payment.condition': (line) => line.condition,
          'grants.payment.paid_on': (line) => line.paidOn,
        },
      });
      for (const changes of events) {
        await context.audit.record({
          action: 'grants.application.payments_changed',
          entityId: submissionId,
          changes,
        });
      }
    }
    return after;
  }

  /** The instalment of the locked application, or a failure that reads as a missing record. */
  async function instalmentOf(tx: Tx, { submissionId, paymentId }: Instalment['params']) {
    if ((await submittedApplication(tx, submissionId, { lock: true })) === undefined) {
      throw deps.notFound();
    }
    const row = await financeDb(tx)
      .selectFrom('grants.payment as p')
      .innerJoin('grants.application as a', 'a.id', 'p.application_id')
      .select((eb) => [
        'p.id',
        eb.cast<string>('p.due_on', 'text').as('due_on'),
        'p.amount_minor',
        eb.cast<string | null>('p.paid_on', 'text').as('paid_on'),
        'p.requested_at',
        // The payee: the organisation, or the person for an individual's grant (#209).
        eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id').as('organisation_id'),
      ])
      .where('p.id', '=', paymentId)
      .where('p.application_id', '=', submissionId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  /**
   * Sends an instalment to Payments, as the session's member. Payments pays
   * the organisation that applied. Sending one that Payments still holds
   * changes nothing and asks Payments again, which answers with the request
   * it has. One whose request Payments cancelled is sent afresh: it meets
   * every check again and is recorded against whoever sends it now (#903).
   */
  async function sendPayment({
    tx,
    context,
    input,
  }: Args<
    Instalment & { query: { withoutAgreement?: 'yes' | undefined } }
  >): Promise<PaymentSchedule> {
    const { submissionId } = input.params;
    const row = await instalmentOf(tx, input.params);
    if (deps.payments === undefined || !(await deps.payments.on(tx))) {
      throw deps.refuse(409, financeMessages.paymentsOff);
    }
    const awardMinor = await award(tx, submissionId);
    if (awardMinor === null) throw deps.refuse(409, financeMessages.notAwarded);
    if (row.paid_on !== null) throw deps.refuse(409, financeMessages.alreadyPaid);
    if (await isClosed(tx, submissionId)) throw deps.refuse(409, awardMessages.closed);
    const inPayments = row.requested_at !== null && (await statesOf(tx, [row.id])).has(row.id);
    const unsigned = !inPayments && (await unsignedBy(tx, submissionId)) !== null;
    if (!inPayments) {
      const hold = await paymentHold(tx, submissionId, row.id);
      if (hold === 'withdrawn') throw deps.refuse(409, awardMessages.offerWithdrawn);
      if (hold === 'release') throw deps.refuse(409, awardMessages.paymentNotReleased);
      if (hold === 'agreement') throw deps.refuse(409, awardMessages.notAccepted);
      if (hold === 'conditions') throw deps.refuse(409, awardMessages.conditionsOpen);
      // The award may have been lowered since its schedule was saved (#1072).
      if ((await readPayments(tx, submissionId)).totals.scheduledMinor > awardMinor) {
        throw deps.refuse(409, financeMessages.scheduleOverAward);
      }
      if (unsigned && input.query.withoutAgreement !== 'yes') {
        throw deps.refuse(409, awardMessages.noAgreementWritten);
      }
      await keepOriginal(tx, context, submissionId, 'payment');
      await financeDb(tx)
        .updateTable('grants.payment')
        .set({ requested_at: new Date(), requested_by: context.membership.id })
        .where('id', '=', row.id)
        .execute();
      await context.audit.record({
        action: 'grants.application.payment_sent',
        entityId: submissionId,
        changes: {
          'grants.payment.id': { after: row.id },
          ...(unsigned ? { 'grants.agreement.state': { after: 'none' } } : {}),
        },
      });
    }
    const sent = await deps.payments.request(tx, context, {
      paymentId: row.id,
      payeePartyId: row.organisation_id,
      amountMinor: Number(row.amount_minor),
      currency: await applicationCurrency(tx, submissionId),
      dueOn: row.due_on,
    });
    // Nothing above stays: the refusal rolls the request's transaction back.
    if (sent !== 'sent') throw deps.refuse(409, noRateMessage(sent.noRate));
    return readPayments(tx, submissionId);
  }

  /** Takes an instalment back from Payments, while its request there still waits. */
  async function takeBackPayment({
    tx,
    context,
    input,
  }: Args<Instalment>): Promise<PaymentSchedule> {
    const { submissionId } = input.params;
    const row = await instalmentOf(tx, input.params);
    if (row.requested_at === null) throw deps.refuse(409, financeMessages.notSent);
    const answer = (await deps.payments?.cancel(tx, context, row.id)) ?? 'none';
    if (answer === 'in_run') throw deps.refuse(409, financeMessages.inRun);
    if (answer === 'paid') throw deps.refuse(409, financeMessages.paidInPayments);
    await financeDb(tx)
      .updateTable('grants.payment')
      .set({ requested_at: null, requested_by: null })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.payment_taken_back',
      entityId: submissionId,
      changes: { 'grants.payment.id': { before: row.id } },
    });
    return readPayments(tx, submissionId);
  }

  async function getSubmissionCountries({
    tx,
    input,
  }: Args<Submission>): Promise<SubmissionCountries> {
    const { submissionId } = input.params;
    if ((await submittedApplication(tx, submissionId)) === undefined) throw deps.notFound();
    return readCountries(tx, submissionId);
  }

  /**
   * Replaces both lists whole. The audit keeps what changed, not both lists
   * whole: each country taken off under before and each one added under
   * after, named with its list ("work GB", "benefit KE"), so the event says
   * which list changed and stays short when the lists are long.
   */
  async function setSubmissionCountries({
    tx,
    context,
    input,
  }: Args<Submission & { body: SubmissionCountriesInput }>): Promise<SubmissionCountries> {
    const { submissionId } = input.params;
    if ((await submittedApplication(tx, submissionId, { lock: true })) === undefined) {
      throw deps.notFound();
    }
    const before = await readCountries(tx, submissionId);
    await replaceCountries(tx, submissionId, input.body, context.membership.id);
    const after = await readCountries(tx, submissionId);
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      await context.audit.record({
        action: 'grants.application.countries_changed',
        entityId: submissionId,
        changes: {
          'grants.application_country.country_code': {
            before: countriesOnlyIn(before, after),
            after: countriesOnlyIn(after, before),
          },
        },
      });
    }
    return after;
  }

  return {
    /** Not routes: what the award handlers share with these. */
    schedule: { readPayments, readBudget, writeBudget, writeSchedule },
    getSubmissionCountries,
    setSubmissionCountries,
    getBudget,
    setBudget,
    getPayments,
    setPayments,
    sendPayment,
    takeBackPayment,
  };
}
