// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Everything the figures are worked out from, read once for a request: the
// funds, their budgets with approved moves, and what each use draws on them.
// Nothing here is stored, so a figure is never out of step with the awards
// and payments it comes from (ADR 0041).

import { currencyOf, type Currency } from '@pixel-scientists/domain/platform';

import {
  figuresOf,
  fundFlows,
  inPeriod,
  leftOf,
  receivedIn,
  stateOf,
  useWarnings,
  type AccountsFigure,
  type CurrencyFigures,
  type Dates,
  type Figures,
  type FundFlow,
  type FundRow,
  type FundSettings,
  type FundUse,
  type Income,
  type Left,
  type Period,
  type Share,
  type Use,
  type UseShare,
  type UseWarning,
} from '../contracts/index.ts';
import {
  daysBetween,
  fundsDb,
  isoOrNull,
  type FundsDependencies,
  type SourceIncome,
  type SourceUse,
  type Tx,
} from './context.ts';
import { readPeriods } from './periods.ts';
import { readSettings, typeOf } from './settings.ts';

export interface FundRecord {
  readonly id: string;
  readonly name: string;
  readonly code: string | null;
  readonly typeKey: string;
  readonly currency: Currency;
  readonly uses: readonly FundUse[];
  readonly programmeIds: readonly string[];
  readonly spendFrom: string | null;
  readonly spendBy: string | null;
  readonly closedAt: Date | null;
}

/** A row of funds.allocation: one fund's part of an award or a payment. */
export interface Allocation extends UseShare {
  readonly sourceKind: string;
  readonly sourceId: string;
}

export interface BudgetRecord {
  readonly setMinor: number;
  readonly movedMinor: number;
  readonly note: string;
}

/** A use with every part of every payment, by the fund it draws on. */
export interface FundedUse {
  readonly use: SourceUse;
  readonly shares: readonly Allocation[];
  /** Payments with funds of their own, by payment id. */
  readonly own: ReadonlyMap<string, readonly Allocation[]>;
  readonly flows: readonly FundFlow[];
}

export interface Book {
  readonly today: string;
  readonly settings: FundSettings;
  readonly periods: readonly Period[];
  readonly funds: ReadonlyMap<string, FundRecord>;
  readonly uses: readonly FundedUse[];
  /** The flows of every use that draw on a fund, by fund id. */
  readonly flowsOf: (fundId: string) => readonly FundFlow[];
  readonly budgetOf: (fundId: string, periodId: string) => BudgetRecord | undefined;
  /** What came in for a fund in its own currency, by fund id, and the fees that come off it. */
  readonly incomeOf: (fundId: string) => readonly Income[];
  /** What came in that belongs to no fund, or is in a currency its fund does not have. Fees too. */
  readonly stray: readonly SourceIncome[];
  /** The latest figure the accounts gave for a fund. */
  readonly figureOf: (fundId: string) => AccountsFigure | null;
}

export async function readFundRecords(tx: Tx): Promise<ReadonlyMap<string, FundRecord>> {
  const db = fundsDb(tx);
  const rows = await db
    .selectFrom('funds.fund')
    .select((eb) => [
      'id',
      'name',
      'code',
      'type_key',
      'currency',
      'uses',
      eb.cast<string | null>('spend_from', 'text').as('spend_from'),
      eb.cast<string | null>('spend_by', 'text').as('spend_by'),
      'closed_at',
    ])
    .orderBy((eb) => eb.fn('lower', ['name']))
    .orderBy('id')
    .execute();
  const programmes = Map.groupBy(
    await db.selectFrom('funds.fund_programme').select(['fund_id', 'programme_id']).execute(),
    (row) => row.fund_id,
  );
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        name: row.name,
        code: row.code,
        typeKey: row.type_key,
        currency: currencyOf(row.currency),
        uses: row.uses as FundUse[],
        programmeIds: (programmes.get(row.id) ?? []).map((entry) => entry.programme_id),
        spendFrom: row.spend_from,
        spendBy: row.spend_by,
        closedAt: row.closed_at,
      },
    ]),
  );
}

async function readAllocations(
  tx: Tx,
  funds: ReadonlyMap<string, FundRecord>,
): Promise<Allocation[]> {
  const rows = await fundsDb(tx)
    .selectFrom('funds.allocation')
    .select(['fund_id', 'source_kind', 'source_id', 'amount_minor', 'warnings', 'reason'])
    // The order the parts were saved in, which is who a penny left over goes to first.
    .orderBy('created_at')
    .orderBy('amount_minor', 'desc')
    .orderBy('fund_id')
    .execute();
  return rows.map((row) => ({
    fundId: row.fund_id,
    fundName: funds.get(row.fund_id)?.name ?? '',
    amountMinor: Number(row.amount_minor),
    warnings: row.warnings.filter((code): code is UseWarning =>
      (useWarnings as readonly string[]).includes(code),
    ),
    reason: row.reason,
    sourceKind: row.source_kind,
    sourceId: row.source_id,
  }));
}

const cell = (fundId: string, periodId: string) => `${fundId} ${periodId}`;

async function readBudgets(tx: Tx): Promise<ReadonlyMap<string, BudgetRecord>> {
  const db = fundsDb(tx);
  const [budgets, moves] = [
    await db
      .selectFrom('funds.budget')
      .select(['fund_id', 'period_id', 'amount_minor', 'note'])
      .execute(),
    await db
      .selectFrom('funds.budget_move')
      .select(['from_fund_id', 'from_period_id', 'to_fund_id', 'to_period_id', 'amount_minor'])
      .where('status', '=', 'applied')
      .execute(),
  ];
  const moved = new Map<string, number>();
  const add = (key: string, amount: number) => moved.set(key, (moved.get(key) ?? 0) + amount);
  for (const move of moves) {
    add(cell(move.from_fund_id, move.from_period_id), -Number(move.amount_minor));
    add(cell(move.to_fund_id, move.to_period_id), Number(move.amount_minor));
  }
  return new Map(
    budgets.map((row) => {
      const key = cell(row.fund_id, row.period_id);
      return [
        key,
        { setMinor: Number(row.amount_minor), movedMinor: moved.get(key) ?? 0, note: row.note },
      ];
    }),
  );
}

/** A use with the parts of each payment worked out from its shares. */
export function funded(use: SourceUse, allocations: readonly Allocation[]): FundedUse {
  const shares = allocations.filter((entry) => entry.sourceKind === use.source.kind);
  const own = Map.groupBy(
    allocations.filter((entry) => entry.sourceKind === use.source.paymentKind),
    (entry) => entry.sourceId,
  );
  return { use, shares, own, flows: fundFlows(use, shares, own) };
}

/** The figures copied from the accounts, latest day first, but for those taken out. */
export async function readFigures(tx: Tx, fundId?: string) {
  const rows = await fundsDb(tx)
    .selectFrom('funds.accounts_figure')
    .select((eb) => [
      'id',
      'fund_id',
      eb.cast<string>('as_at', 'text').as('as_at'),
      'amount_minor',
      'overdrawn',
      'promised_minor',
    ])
    .where('removed_at', 'is', null)
    .$if(fundId !== undefined, (query) => query.where('fund_id', '=', fundId ?? ''))
    .orderBy('as_at', 'desc')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    fundId: row.fund_id,
    asAt: row.as_at,
    amountMinor: row.overdrawn ? -Number(row.amount_minor) : Number(row.amount_minor),
    promisedMinor: Number(row.promised_minor),
  }));
}

/**
 * Which fund income counts in: the one named for it, or the one set for income
 * with none. A fee names no fund, so it comes off the one set for income with
 * none, as the accounts have it.
 */
export function placedIncome(
  incomes: readonly SourceIncome[],
  funds: ReadonlyMap<string, Pick<FundRecord, 'currency'>>,
  incomeFundId: string | null,
): { readonly of: ReadonlyMap<string, readonly SourceIncome[]>; readonly stray: SourceIncome[] } {
  const of = new Map<string, SourceIncome[]>();
  const stray: SourceIncome[] = [];
  for (const income of incomes) {
    const named = income.fundId !== null && funds.has(income.fundId) ? income.fundId : incomeFundId;
    if (named === null || funds.get(named)?.currency !== income.currency) {
      stray.push(income);
      continue;
    }
    const some = of.get(named);
    if (some === undefined) of.set(named, [income]);
    else some.push(income);
  }
  return { of, stray };
}

export async function readBook(deps: FundsDependencies, tx: Tx): Promise<Book> {
  const today = await deps.today(tx);
  const settings = await readSettings(tx);
  const periods = await readPeriods(tx, today);
  const funds = await readFundRecords(tx);
  const allocations = Map.groupBy(await readAllocations(tx, funds), (entry) => entry.sourceId);
  const budgets = await readBudgets(tx);
  const income = placedIncome(await deps.income(tx), funds, settings.incomeFundId);
  const figures = Map.groupBy(await readFigures(tx), (figure) => figure.fundId);
  const uses = (await deps.uses(tx)).map((use) =>
    funded(
      use,
      [use.id, ...use.flows.map((flow) => flow.id)].flatMap((id) => allocations.get(id) ?? []),
    ),
  );
  const flows = Map.groupBy(
    uses.flatMap((use) => use.flows),
    (flow) => flow.fundId,
  );
  return {
    today,
    settings,
    periods,
    funds,
    uses,
    flowsOf: (fundId) => flows.get(fundId) ?? [],
    budgetOf: (fundId, periodId) => budgets.get(cell(fundId, periodId)),
    incomeOf: (fundId) => income.of.get(fundId) ?? [],
    stray: income.stray,
    figureOf: (fundId) => figures.get(fundId)?.[0] ?? null,
  };
}

export const budgetMinor = (budget: BudgetRecord | undefined): number | null =>
  budget === undefined ? null : budget.setMinor + budget.movedMinor;

/** A fund's figures in a period: its own budget there, and the money dated in it. */
export function periodFigures(book: Book, fundId: string, period: Period | null): Figures {
  if (period === null) return figuresOf([], null);
  return figuresOf(
    book.flowsOf(fundId).filter((flow) => inPeriod(flow.on, period)),
    budgetMinor(book.budgetOf(fundId, period.id)),
  );
}

/** A fund's figures over its whole life: every budget it has had, and everything drawn on it. */
export function lifeFigures(book: Book, fundId: string): Figures {
  const budgets = book.periods
    .map((period) => budgetMinor(book.budgetOf(fundId, period.id)))
    .filter((amount) => amount !== null);
  return figuresOf(
    book.flowsOf(fundId),
    budgets.length === 0 ? null : budgets.reduce((total, amount) => total + amount, 0),
  );
}

const undated = (book: Book, fundId: string): number =>
  book
    .flowsOf(fundId)
    .filter((flow) => flow.on === null)
    .reduce((total, flow) => total + flow.amountMinor, 0);

/** What is left in a fund, were `flows` what draws on it. */
export const fundLeft = (
  book: Book,
  fundId: string,
  flows: readonly FundFlow[] = book.flowsOf(fundId),
): Left | null => leftOf(book.figureOf(fundId), flows, book.incomeOf(fundId));

/** A fund with its figures over `within`, or over its whole life. */
export function toFundRow(
  book: Book,
  fund: FundRecord,
  figures: Figures,
  within: Dates | null,
): FundRow {
  const { key, label, treatment } = typeOf(book.settings, fund.typeKey);
  return {
    id: fund.id,
    name: fund.name,
    code: fund.code,
    type: { key, label, treatment },
    currency: fund.currency,
    spendBy: fund.spendBy,
    daysLeft: fund.spendBy === null ? null : daysBetween(book.today, fund.spendBy),
    closedAt: isoOrNull(fund.closedAt),
    figures,
    receivedMinor: receivedIn(
      within === null
        ? book.incomeOf(fund.id)
        : book.incomeOf(fund.id).filter(({ on }) => inPeriod(on, within)),
    ),
    left: fundLeft(book, fund.id),
    undatedMinor: undated(book, fund.id),
  };
}

export const isOver = (row: FundRow): boolean =>
  row.figures.freeMinor !== null && row.figures.freeMinor < 0;

/** More is promised from it than is left in it. */
export const isShort = (row: FundRow): boolean => row.left !== null && row.left.afterMinor < 0;

/** Its last day to spend is near or past, and there is still money in its budget. */
export const isEnding = (row: FundRow, warnDays: number): boolean =>
  row.closedAt === null &&
  row.daysLeft !== null &&
  row.daysLeft <= warnDays &&
  row.figures.freeMinor !== null &&
  row.figures.freeMinor > 0;

function totalLeft(rows: readonly FundRow[]): CurrencyFigures['left'] {
  const known = rows.flatMap(({ left }) => (left === null ? [] : [left]));
  if (known.length === 0) return null;
  const sum = (read: (left: Left) => number) => known.reduce((all, left) => all + read(left), 0);
  return {
    leftMinor: sum((left) => left.leftMinor),
    promisedMinor: sum((left) => left.promisedMinor),
    afterMinor: sum((left) => left.afterMinor),
    funds: known.length,
    without: rows.length - known.length,
  };
}

/** Totals for each currency, never across them. A total has a budget once any of its funds has. */
export function totalsOf(rows: readonly FundRow[]): CurrencyFigures[] {
  const totals = new Map<Currency, CurrencyFigures>();
  const plus = (a: number | null, b: number | null) =>
    a === null && b === null ? null : (a ?? 0) + (b ?? 0);
  for (const { currency, figures, undatedMinor, receivedMinor } of rows) {
    const so = totals.get(currency);
    totals.set(currency, {
      currency,
      budgetMinor: plus(so?.budgetMinor ?? null, figures.budgetMinor),
      spentMinor: (so?.spentMinor ?? 0) + figures.spentMinor,
      promisedMinor: (so?.promisedMinor ?? 0) + figures.promisedMinor,
      freeMinor: null,
      undatedMinor: (so?.undatedMinor ?? 0) + undatedMinor,
      receivedMinor: (so?.receivedMinor ?? 0) + receivedMinor,
      left: null,
    });
  }
  return [...totals.values()].map((total) => ({
    ...total,
    left: totalLeft(rows.filter((row) => row.currency === total.currency)),
    freeMinor:
      total.budgetMinor === null
        ? null
        : total.budgetMinor - total.spentMinor - total.promisedMinor,
  }));
}

const plainShare = ({ fundId, fundName, amountMinor, warnings, reason }: Allocation): UseShare => ({
  fundId,
  fundName,
  amountMinor,
  warnings,
  reason,
});

export function toUse({ use, shares }: FundedUse): Use {
  return {
    id: use.id,
    name: use.name,
    use: use.use,
    programme: use.programme,
    path: use.path,
    currency: currencyOf(use.currency),
    amountMinor: use.amountMinor,
    allocatedMinor: shares.reduce((total, share) => total + share.amountMinor, 0),
    state: stateOf(use, shares),
    closed: use.closed,
    funds: shares.map(plainShare),
  };
}

export { plainShare, type Dates, type Share };
