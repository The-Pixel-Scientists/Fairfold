// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grant's spending over time, as the spending page and the grant's own
// page show it: a chart of what had been spent by each date reported
// against what the budget planned, and a table of the same figures, which
// is how a screen reader or a printout reads them.

import { dateFormatOf, formatMoney, isCurrency } from '@pixel-scientists/domain/platform';
import { plannedSeries, planWithin, spentSeries } from '@pixel-scientists/grants/contracts';
import type { BudgetLine, SpendReport, WorkDates } from '@pixel-scientists/grants/contracts';
import { RunningTotalChart, cx, useTenantDay } from '@pixel-scientists/ui';

/** An amount in the grant's currency (#144), or "Not set". */
export const pounds = (amountMinor: number | null, currency: string) =>
  amountMinor === null
    ? 'Not set'
    : formatMoney({ amountMinor, currency: isCurrency(currency) ? currency : 'GBP' });

const dates = dateFormatOf({
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** A date as people read it: "30 November 2026". */
export const dateWords = (date: string) => dates.format(new Date(`${date.slice(0, 10)}T00:00:00Z`));

/** What was committed to a line: what the award contracted, or what was planned while nothing is. */
export const committedOf = (line: BudgetLine) => line.contractedMinor ?? line.plannedMinor;

/** A share as a whole percentage, or a dash with nothing committed. */
export const used = (spent: number, committed: number) =>
  committed === 0 ? '–' : `${String(Math.round((spent / committed) * 100))}%`;

export const cell = 'px-3 py-2 align-middle';
export const number = `${cell} text-right tabular-nums whitespace-nowrap`;

/** Every spending report so far, with a chart of spending against the plan and a table of the same figures. */
export function SpendHistory({
  history,
  lines,
  work,
  agreedMinor,
  currency = 'GBP',
}: {
  history: readonly SpendReport[];
  lines: readonly BudgetLine[];
  /** The days the work runs, which the plan is spread over. */
  work: WorkDates;
  agreedMinor: number;
  /** The grant's currency (#144). */
  currency?: string;
}) {
  const tenantDay = useTenantDay();
  if (history.length === 0) {
    return (
      <p className="max-w-prose text-body text-muted">
        No spending has been reported yet. Each time you save, we keep what you had spent by the
        date you give, so you and the funder can see your spending over time.
      </p>
    );
  }
  const latestFirst = [...history].reverse();
  return (
    <div className="flex flex-col gap-5">
      <RunningTotalChart
        title="Spent so far, against the plan"
        points={spentSeries(history)}
        pointsLabel="Spent"
        plan={planWithin(
          plannedSeries(lines.map((line) => ({ ...line, committedMinor: committedOf(line) }))),
          work.startsOn,
          work.endsOn,
        )}
        planLabel="Planned"
        ceiling={{ value: agreedMinor, label: 'Agreed' }}
        format={(amountMinor) => pounds(amountMinor, currency)}
        formatDate={dateWords}
      />
      <div
        role="region"
        aria-label="Spending reports, latest first"
        tabIndex={0}
        className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <table className="w-full border-collapse text-body text-ink">
          <caption className="sr-only">Spending reports, latest first</caption>
          <thead>
            <tr className="border-b border-divider text-left text-sm text-muted">
              <th scope="col" className={cx(cell, 'pl-0 font-medium')}>
                Spending up to
              </th>
              <th scope="col" className={cx(number, 'font-medium')}>
                Spent so far
              </th>
              <th scope="col" className={cx(number, 'hidden font-medium sm:table-cell')}>
                Since the report before
              </th>
              <th scope="col" className={cx(number, 'hidden pr-0 font-medium sm:table-cell')}>
                Sent
              </th>
            </tr>
          </thead>
          <tbody>
            {latestFirst.map((report, index) => {
              const before = latestFirst[index + 1];
              return (
                <tr key={report.periodEnd} className="border-b border-divider">
                  <th scope="row" className={cx(cell, 'pl-0 text-left font-normal')}>
                    {dateWords(report.periodEnd)}
                  </th>
                  <td className={number}>
                    {pounds(report.actualMinor, currency)}{' '}
                    <span className="text-sm text-muted">
                      ({used(report.actualMinor, report.committedMinor)})
                    </span>
                  </td>
                  <td className={cx(number, 'hidden sm:table-cell')}>
                    {before === undefined
                      ? '–'
                      : `${report.actualMinor >= before.actualMinor ? '+' : '−'}${pounds(Math.abs(report.actualMinor - before.actualMinor), currency)}`}
                  </td>
                  <td className={cx(number, 'hidden pr-0 text-muted sm:table-cell')}>
                    {dateWords(tenantDay(report.reportedAt))}
                    {report.replacedFrom !== null && (
                      <span className="block text-sm">
                        Replaced one first sent {dateWords(tenantDay(report.replacedFrom))}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
