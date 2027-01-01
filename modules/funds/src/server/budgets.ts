// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Budgets: every fund's in one period, one fund's in every period, and
// setting one. The database refuses a change once the period or the fund is
// closed.

import {
  fundsRefusals,
  type BudgetInput,
  type FundBudgets,
  type PeriodBudgets,
} from '../contracts/index.ts';
import { periodFigures, readBook, toFundRow, type Book } from './book.ts';
import {
  changesBetween,
  constraintOf,
  fundsDb,
  iso,
  type Args,
  type FundsDependencies,
  type Tx,
} from './context.ts';
import { NEVER } from './last-changes.ts';
import { choosePeriod } from './periods.ts';

export function budgetHandlers(deps: FundsDependencies) {
  const position = (book: Book, fundId: string, period: Book['periods'][number]) => {
    const budget = book.budgetOf(fundId, period.id);
    return {
      setMinor: budget?.setMinor ?? null,
      movedMinor: budget?.movedMinor ?? 0,
      note: budget?.note ?? '',
      updatedAt: iso(budget?.updatedAt ?? NEVER),
      figures: periodFigures(book, fundId, period),
    };
  };

  async function readFundBudgets(tx: Tx, fundId: string): Promise<FundBudgets> {
    const book = await readBook(deps, tx);
    const fund = book.funds.get(fundId);
    if (fund === undefined) throw deps.notFound();
    return {
      currency: fund.currency,
      budgets: book.periods.map((period) => ({ period, ...position(book, fundId, period) })),
    };
  }

  const getFundBudgets = ({ tx, input }: Args<{ params: { fundId: string } }>) =>
    readFundBudgets(tx, input.params.fundId);

  async function getPeriodBudgets({
    tx,
    input,
  }: Args<{ query: { period?: string | undefined } }>): Promise<PeriodBudgets> {
    const book = await readBook(deps, tx);
    const period = choosePeriod(deps, book.periods, book.today, input.query.period);
    if (period === null) return { period, previous: null, budgets: [] };
    const previous = book.periods.find((entry) => entry.endsOn < period.startsOn) ?? null;
    return {
      period,
      previous,
      budgets: [...book.funds.values()]
        // A closed fund shows where it had a budget, so an old period still adds up.
        .filter((fund) => fund.closedAt === null || book.budgetOf(fund.id, period.id) !== undefined)
        .map((fund) => {
          const now = position(book, fund.id, period);
          const { id, name, code, type, currency, closedAt } = toFundRow(
            book,
            fund,
            now.figures,
            period,
          );
          return {
            fund: { id, name, code, type, currency, closedAt },
            ...now,
            previousFigures: previous === null ? null : periodFigures(book, fund.id, previous),
          };
        }),
    };
  }

  async function setFundBudget({
    tx,
    context,
    input,
  }: Args<{
    params: { fundId: string; periodId: string };
    body: BudgetInput;
  }>): Promise<FundBudgets> {
    const { fundId, periodId } = input.params;
    const { amountMinor, note } = input.body;
    const db = fundsDb(tx);
    const fund = await db
      .selectFrom('funds.fund')
      .select('currency')
      .where('id', '=', fundId)
      .executeTakeFirst();
    const period = await db
      .selectFrom('funds.period')
      .select('id')
      .where('id', '=', periodId)
      .executeTakeFirst();
    if (fund === undefined || period === undefined) throw deps.notFound();
    const before = await db
      .selectFrom('funds.budget')
      .select(['amount_minor', 'note'])
      .where('fund_id', '=', fundId)
      .where('period_id', '=', periodId)
      .forUpdate()
      .executeTakeFirst();
    const values = { amount_minor: amountMinor, note };
    const changes = changesBetween(
      'funds.budget',
      before === undefined ? {} : { ...before, amount_minor: Number(before.amount_minor) },
      values,
      ['note'],
    );
    if (Object.keys(changes).length === 0) return readFundBudgets(tx, fundId);
    try {
      await db
        .insertInto('funds.budget')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          fund_id: fundId,
          period_id: periodId,
          currency: fund.currency,
          ...values,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .onConflict((conflict) =>
          conflict
            .constraint('budget_once')
            .doUpdateSet({ ...values, updated_by: context.membership.id }),
        )
        .execute();
    } catch (error) {
      const constraint = constraintOf(error);
      if (constraint === 'budget_period_closed') {
        throw deps.refuse(409, fundsRefusals.periodClosed);
      }
      if (constraint === 'budget_fund_closed') throw deps.refuse(409, fundsRefusals.fundClosed);
      throw error;
    }
    await context.audit.record({
      action: 'funds.fund.budget_set',
      entityId: fundId,
      changes: { 'funds.budget.period_id': { after: periodId }, ...changes },
      ...(before === undefined || before.note === note
        ? {}
        : { earlier: { 'funds.budget.note': before.note } }),
    });
    return readFundBudgets(tx, fundId);
  }

  return { getFundBudgets, getPeriodBudgets, setFundBudget };
}
