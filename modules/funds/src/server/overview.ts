// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The landing page: where the budgets stand in the period, and how many
// things need someone. Each count is the length of a list the member can
// open, worked out by the same rules.

import { receivedIn, type FundsOverview } from '../contracts/index.ts';
import {
  isEnding,
  isOver,
  isShort,
  periodFigures,
  readBook,
  toFundRow,
  totalsOf,
  toUse,
  type Book,
} from './book.ts';
import { fundsDb, type Args, type FundsDependencies } from './context.ts';
import { readDue } from './charges.ts';
import { choosePeriod } from './periods.ts';

/** What came in that no fund has, for each currency. A fee is no income, so none is in it. */
function strays({ stray }: Book): FundsOverview['strayIncome'] {
  return [...Map.groupBy(stray, ({ currency }) => currency)]
    .map(([currency, some]) => ({
      currency,
      amountMinor: receivedIn(some),
      gifts: some
        .filter(({ kind, state }) => kind === 'gift' && state === 'received')
        .reduce((sum, { count }) => sum + count, 0),
    }))
    .filter(({ amountMinor }) => amountMinor !== 0);
}

export function overviewHandlers(deps: FundsDependencies) {
  async function getFundsOverview({ tx }: Args<unknown>): Promise<FundsOverview> {
    const book = await readBook(deps, tx);
    const period = choosePeriod(deps, book.periods, book.today, undefined);
    const open = [...book.funds.values()]
      .filter((fund) => fund.closedAt === null)
      .map((fund) => toFundRow(book, fund, periodFigures(book, fund.id, period), period));
    const uses = book.uses.map(toUse).filter((use) => !use.closed);
    const { count } = await fundsDb(tx)
      .selectFrom('funds.budget_move')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('status', '=', 'requested')
      .executeTakeFirstOrThrow();
    return {
      period,
      totals: totalsOf(open),
      openFunds: open.length,
      todo: {
        awardsUnfunded: uses.filter((use) => use.state === 'none').length,
        awardsUneven: uses.filter((use) => use.state === 'short' || use.state === 'over').length,
        fundsOver: open.filter(isOver).length,
        fundsShort: open.filter(isShort).length,
        fundsEnding: open.filter((row) => isEnding(row, book.settings.warnDays)).length,
        fundsUnbudgeted:
          period === null ? 0 : open.filter((row) => row.figures.budgetMinor === null).length,
        movesWaiting: Number(count),
        chargesDue: (await readDue(tx, book)).length,
      },
      strayIncome: strays(book),
      warnDays: book.settings.warnDays,
    };
  }

  return { getFundsOverview };
}
