// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A submitted application's project budget and payment schedule, and the
// funder's commitment schedule (v0.3.0), matched with their contracts in
// apps/api/src/modules.ts. A budget or schedule is replaced whole, in one
// transaction with the application row locked, so two saves run one after
// the other. The audit records which changed, never the amounts.

import type {
  Budget,
  BudgetInput,
  CommitmentQuery,
  CommitmentSchedule,
  PaymentSchedule,
  PaymentsInput,
} from '../../contracts/index.ts';
import { financeMessages, paymentsInputSchema } from '../../contracts/index.ts';
import { submittedApplication } from '../notes/application.ts';
import type { Args, GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { financeDb, minor } from './tables.ts';

type Submission = { params: { submissionId: string } };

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

export function financeHandlers(deps: Pick<GrantsDependencies, 'notFound' | 'refuse'>) {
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
      currency: 'GBP',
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

  async function award(tx: Tx, applicationId: string) {
    const decision = await financeDb(tx)
      .selectFrom('grants.decision')
      .select(['outcome', 'amount_minor'])
      .where('application_id', '=', applicationId)
      .executeTakeFirst();
    return decision?.outcome === 'accepted' ? minor(decision.amount_minor) : null;
  }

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
      ])
      .where('application_id', '=', applicationId)
      .orderBy('position')
      .execute();
    const payments = rows.map((row) => ({
      id: row.id,
      dueOn: row.due_on,
      amountMinor: Number(row.amount_minor),
      basis: row.basis,
      condition: row.condition,
      paidOn: row.paid_on,
    }));
    const awardMinor = await award(tx, applicationId);
    const scheduledMinor = sum(payments.map((payment) => payment.amountMinor));
    return {
      currency: 'GBP',
      awardMinor,
      payments,
      totals: {
        scheduledMinor,
        paidMinor: sum(
          payments.filter((payment) => payment.paidOn !== null).map((p) => p.amountMinor),
        ),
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
    // The route has parsed the body already; this fills in the defaults for the type.
    const { payments } = paymentsInputSchema.parse(input.body);
    const awardMinor = await award(tx, submissionId);
    if (awardMinor === null && payments.length > 0) {
      throw deps.refuse(409, financeMessages.notAwarded);
    }
    if (awardMinor !== null && sum(payments.map((p) => p.amountMinor)) > awardMinor) {
      throw deps.refuse(409, financeMessages.overAward);
    }
    const db = financeDb(tx);
    const before = await readPayments(tx, submissionId);
    await db.deleteFrom('grants.payment').where('application_id', '=', submissionId).execute();
    if (payments.length > 0) {
      await db
        .insertInto('grants.payment')
        .values((eb) =>
          payments.map((payment, index) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            application_id: submissionId,
            due_on: payment.dueOn,
            amount_minor: payment.amountMinor,
            basis: payment.basis,
            condition: payment.condition,
            paid_on: payment.paidOn,
            position: index + 1,
            created_by: context.membership.id,
          })),
        )
        .execute();
    }
    const after = await readPayments(tx, submissionId);
    const shape = (schedule: PaymentSchedule) =>
      JSON.stringify(schedule.payments, (key, value: unknown) =>
        key === 'id' ? undefined : value,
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

    const rows = await db
      .selectFrom('grants.payment as p')
      .innerJoin('grants.decision as d', 'd.application_id', 'p.application_id')
      .select((eb) => [
        eb.cast<string>('p.due_on', 'text').as('due_on'),
        'p.amount_minor',
        'p.basis',
      ])
      .where('p.paid_on', 'is', null)
      .where('d.outcome', '=', 'accepted')
      .execute();

    const empty = () => ({ liabilityMinor: 0, contingentMinor: 0, payments: 0 });
    const byMonth = new Map(months.map((month) => [month, empty()]));
    const later = empty();
    for (const row of rows) {
      const month = monthOf(row.due_on);
      // A payment past due and not made counts in the first month.
      const bucket = month > last ? later : (byMonth.get(month < first ? first : month) ?? later);
      if (row.basis === 'liability') bucket.liabilityMinor += Number(row.amount_minor);
      else bucket.contingentMinor += Number(row.amount_minor);
      bucket.payments += 1;
    }
    return {
      currency: 'GBP',
      months: months.map((month) => ({ month, ...(byMonth.get(month) ?? empty()) })),
      later,
    };
  }

  return { getBudget, setBudget, getPayments, setPayments, getCommitments };
}
