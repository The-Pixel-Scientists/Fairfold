// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The landing page: where the budgets stand in the period, and how many
// things need someone. Each count is the length of a list the member can
// open, worked out by the same rules.

import type { FundsOverview } from '../contracts/index.ts';
import { isEnding, isOver, periodFigures, readBook, toFundRow, totalsOf, toUse } from './book.ts';
import { fundsDb, type Args, type FundsDependencies } from './context.ts';
import { choosePeriod } from './periods.ts';

export function overviewHandlers(deps: FundsDependencies) {
  async function getFundsOverview({ tx }: Args<unknown>): Promise<FundsOverview> {
    const book = await readBook(deps, tx);
    const period = choosePeriod(deps, book.periods, book.today, undefined);
    const open = [...book.funds.values()]
      .filter((fund) => fund.closedAt === null)
      .map((fund) => toFundRow(book, fund, periodFigures(book, fund.id, period)));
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
        fundsEnding: open.filter((row) => isEnding(row, book.settings.warnDays)).length,
        fundsUnbudgeted:
          period === null ? 0 : open.filter((row) => row.figures.budgetMinor === null).length,
        movesWaiting: Number(count),
      },
      warnDays: book.settings.warnDays,
    };
  }

  return { getFundsOverview };
}
