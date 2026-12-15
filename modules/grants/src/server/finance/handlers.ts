// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A submitted application's project budget and payment schedule, and the
// funder's commitment schedule (v0.3.0), matched with their contracts in
// apps/api/src/modules.ts. A budget is replaced whole and a schedule is given
// whole, in one transaction with the application row locked, so two saves
// run one after the other. The audit records which changed, never the
// amounts.
//
// An instalment keeps its id from one save to the next (migration 0146), so
// it can be sent to Payments to be paid (ADR 0052). Grants reaches Payments
// only through the contract the platform passes in: it asks, cancels and
// reads where its requests stand, and never reads a finance table. A sent
// instalment's paid date is the one Payments recorded.

import { applicationCurrencies, applicationCurrency, baseConverter } from '../currency.ts';
import type {
  SubmissionCountries,
  SubmissionCountriesInput,
  Budget,
  BudgetInput,
  CommitmentQuery,
  CommitmentSchedule,
  PaymentBasis,
  PaymentSchedule,
  PaymentsInput,
  SentStatus,
} from '../../contracts/index.ts';
import {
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
import { submittedApplication } from '../notes/application.ts';
import type { Args, GrantsDependencies, SentPaymentState } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { readCountries, replaceCountries } from './countries.ts';
import { financeDb, minor } from './tables.ts';

type Submission = { params: { submissionId: string } };
type Instalment = { params: { submissionId: string; paymentId: string } };

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** `2027-04` for the month a `2027-04-30` date is in. */
const monthOf = (date: string) => date.slice(0, 7);

/** The month after `2027-12`: `2028-01`. */
function nextMonth(month: string): string {
  const [year = 0, number = 1] = month.split('-').map(Number);
  return number === 12
    ? `${String(year + 1)}-01`
    : `${String(year)}-${String(number + 1).padStart(2, '0')}`;
}

export function financeHandlers(
  deps: Pick<GrantsDependencies, 'notFound' | 'refuse' | 'payments'>,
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
    const committed = (line: (typeof lines)[number]) => line.contractedMinor ?? line.plannedMinor;
    const spent = lines.filter((line) => line.actualMinor !== null);
    return {
      currency: await applicationCurrency(tx, applicationId),
      lines,
      totals: {
        plannedMinor: sum(lines.map((line) => line.plannedMinor)),
        contractedMinor: sum(lines.map((line) => line.contractedMinor ?? 0)),
        actualMinor: sum(lines.map((line) => line.actualMinor ?? 0)),
        underspendMinor: Math.max(
          0,
          sum(spent.map(committed)) - sum(spent.map((line) => line.actualMinor ?? 0)),
        ),
      },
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
    const [closed, agreement, open] = await Promise.all([
      isClosed(tx, applicationId),
      agreementState(tx, applicationId),
      openConditions(tx, applicationId),
    ]);
    const heldBy = (id: string): 'agreement' | 'conditions' | null =>
      agreement !== null && agreement !== 'accepted'
        ? 'agreement'
        : open.whole || open.payments.has(id)
          ? 'conditions'
          : null;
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
              },
        held: waiting && !closed ? heldBy(row.id) : null,
      };
    });
    const awardMinor = await award(tx, applicationId);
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
      changes: closed ? 'never' : agreement === 'accepted' ? 'by_variation' : 'directly',
      payments,
      totals: {
        scheduledMinor,
        paidMinor:
          sum(payments.filter((payment) => payment.paidOn !== null).map((p) => p.amountMinor)) +
          sum(earlier.map((row) => Number(row.amount_minor))),
        unscheduledMinor: awardMinor === null ? null : awardMinor - scheduledMinor,
      },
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
    const db = financeDb(tx);
    const before = await readBudget(tx, submissionId);
    await db.deleteFrom('grants.budget_line').where('application_id', '=', submissionId).execute();
    const { lines } = input.body;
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
      await context.audit.record({
        action: 'grants.application.budget_changed',
        entityId: submissionId,
        changes: {
          'grants.budget_line.id': { before: before.lines.length, after: after.lines.length },
        },
      });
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
  }: Args<Submission & { body: PaymentsInput }>): Promise<PaymentSchedule> {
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
    return writeSchedule(tx, context, submissionId, payments, await award(tx, submissionId));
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
      await context.audit.record({
        action: 'grants.application.payments_changed',
        entityId: submissionId,
        changes: {
          'grants.payment.id': { before: before.payments.length, after: after.payments.length },
        },
      });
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
   * the organisation that applied. Sending one already sent changes nothing
   * and asks Payments again, which answers with the request it has.
   */
  async function sendPayment({ tx, context, input }: Args<Instalment>): Promise<PaymentSchedule> {
    const { submissionId } = input.params;
    const row = await instalmentOf(tx, input.params);
    if (deps.payments === undefined || !(await deps.payments.on(tx))) {
      throw deps.refuse(409, financeMessages.paymentsOff);
    }
    if ((await award(tx, submissionId)) === null) {
      throw deps.refuse(409, financeMessages.notAwarded);
    }
    if (row.paid_on !== null) throw deps.refuse(409, financeMessages.alreadyPaid);
    if (await isClosed(tx, submissionId)) throw deps.refuse(409, awardMessages.closed);
    if (row.requested_at === null) {
      const hold = await paymentHold(tx, submissionId, row.id);
      if (hold === 'agreement') throw deps.refuse(409, awardMessages.notAccepted);
      if (hold === 'conditions') throw deps.refuse(409, awardMessages.conditionsOpen);
    }
    if (row.requested_at === null) {
      await financeDb(tx)
        .updateTable('grants.payment')
        .set({ requested_at: new Date(), requested_by: context.membership.id })
        .where('id', '=', row.id)
        .execute();
      await context.audit.record({
        action: 'grants.application.payment_sent',
        entityId: submissionId,
        changes: { 'grants.payment.id': { after: row.id } },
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

  async function getCommitments({
    tx,
    input,
  }: Args<{ query: CommitmentQuery }>): Promise<CommitmentSchedule> {
    const db = financeDb(tx);
    const { thisMonth } = await db
      .selectNoFrom((eb) =>
        eb
          .fn<string>('to_char', [
            eb.fn('timezone', [eb.val('UTC'), eb.fn('now', [])]),
            eb.val('YYYY-MM'),
          ])
          .as('thisMonth'),
      )
      .executeTakeFirstOrThrow();
    const first = input.query.from ?? thisMonth;
    const count = Number(input.query.months ?? '12');
    const months = [first];
    while (months.length < count) months.push(nextMonth(months.at(-1) ?? first));
    const last = months.at(-1) ?? first;

    const unpaid = await db
      .selectFrom('grants.payment as p')
      .innerJoin('grants.decision as d', 'd.application_id', 'p.application_id')
      .select((eb) => [
        'p.id',
        eb.cast<string>('p.due_on', 'text').as('due_on'),
        'p.application_id',
        'p.amount_minor',
        'p.basis',
        'p.requested_at',
      ])
      .where('p.paid_on', 'is', null)
      .where('d.outcome', '=', 'accepted')
      // A closed award's unpaid instalments were released when it closed.
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('grants.closeout as c')
              .select('c.id')
              .whereRef('c.application_id', '=', 'p.application_id'),
          ),
        ),
      )
      .execute();
    // A payment sent to Payments is made once Payments says it is paid.
    const states = await statesOf(
      tx,
      unpaid.filter((row) => row.requested_at !== null).map((row) => row.id),
    );
    const rows = unpaid.filter((row) => states.get(row.id)?.status !== 'paid');
    // Grants in other currencies count at today's rate, in the base currency (#144).
    const currencies = await applicationCurrencies(
      tx,
      rows.map((row) => row.application_id),
    );
    const toBase = await baseConverter(tx);

    const empty = () => ({ liabilityMinor: 0, contingentMinor: 0, payments: 0 });
    const byMonth = new Map(months.map((month) => [month, empty()]));
    const later = empty();
    for (const row of rows) {
      const month = monthOf(row.due_on);
      // A payment past due and not made counts in the first month.
      const bucket = month > last ? later : (byMonth.get(month < first ? first : month) ?? later);
      const inBase = toBase.toBase({
        amountMinor: Number(row.amount_minor),
        currency: currencies.get(row.application_id) ?? toBase.base,
      });
      if (inBase === null) continue;
      if (row.basis === 'liability') bucket.liabilityMinor += inBase.amountMinor;
      else bucket.contingentMinor += inBase.amountMinor;
      bucket.payments += 1;
    }
    return {
      currency: toBase.base,
      months: months.map((month) => ({ month, ...(byMonth.get(month) ?? empty()) })),
      later,
      // Read last: toBase above notes each currency it had no rate for.
      missingRates: [...toBase.missing],
    };
  }

  async function getSubmissionCountries({
    tx,
    input,
  }: Args<Submission>): Promise<SubmissionCountries> {
    const { submissionId } = input.params;
    if ((await submittedApplication(tx, submissionId)) === undefined) throw deps.notFound();
    return readCountries(tx, submissionId);
  }

  /** Replaces both lists whole, and audits a change by how many countries each holds. */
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
            before: [...before.work, ...before.benefit],
            after: [...after.work, ...after.benefit],
          },
        },
      });
    }
    return after;
  }

  return {
    /** Not routes: what the award handlers share with these. */
    schedule: { readPayments, readBudget, writeSchedule },
    getSubmissionCountries,
    setSubmissionCountries,
    getBudget,
    setBudget,
    getPayments,
    setPayments,
    sendPayment,
    takeBackPayment,
    getCommitments,
  };
}
