// SPDX-License-Identifier: AGPL-3.0-or-later

import { Notice, useWording } from '@pixel-scientists/ui';
import { monitoringColumnWords, withheldMessage } from '../../contracts/index.ts';
import type { MonitoringCell, MonitoringReport } from '../../contracts/index.ts';
import { answerWords, breakdownLabels, questionWords } from '../format.ts';
import { BreakdownChart } from './BreakdownChart.tsx';
import { MonitoringChart } from './MonitoringChart.tsx';
import { cellText, shareOf, shareText } from './suppressed.ts';

const heading = 'px-3 py-2 font-semibold text-ink';
const th = `${heading} text-start`;
const figureHeading = `${heading} text-end`;
const td = 'px-3 py-2 text-end tabular-nums';

/**
 * An equality monitoring report as the response gives it: a semantic table
 * with each hidden cell in words, a note on why, and a chart. A breakdown
 * also says what share of an answer's people a figure is, worked out from two
 * figures the table shows and never from a hidden one.
 */
export function MonitoringTable({ report, title }: { report: MonitoringReport; title: string }) {
  const word = useWording();
  const { breakdown, disclosureRule, result } = report;
  const { threshold } = disclosureRule;
  const version =
    disclosureRule.version === null
      ? 'the platform minimum'
      : `version ${String(disclosureRule.version)}`;
  if (result.status === 'withheld') {
    return (
      <Notice tone="info" title="This report is not shown">
        {withheldMessage}
      </Notice>
    );
  }
  const { columns, rows, totals } = result.table;
  const rule =
    disclosureRule.version === null
      ? 'the platform’s disclosure rule'
      : `disclosure rule ${version}`;
  const by = breakdown === null ? '' : `, by ${breakdownLabels[breakdown].toLowerCase()}`;
  const caption = `${title}: ${questionWords(report.question)}${by} (${rule})`;
  const names = columns.map((column) => monitoringColumnWords(column, report.columnNames, word));
  const cell = (value: MonitoringCell, key: string, total?: MonitoringCell) => {
    const share = total === undefined ? null : shareOf(value, total);
    return (
      <td key={key} className={td}>
        {cellText(value)}
        {share !== null && <span className="text-muted"> ({shareText(share)})</span>}
      </td>
    );
  };
  return (
    <div className="flex flex-col gap-4">
      <div
        role="region"
        aria-label={`${title}, table`}
        tabIndex={0}
        className="overflow-x-auto rounded-md border border-divider"
      >
        <table className="w-full border-collapse text-body">
          <caption className="px-3 py-2 text-start text-body font-medium text-ink">
            {caption}
          </caption>
          <thead className="bg-sunken">
            <tr>
              <th scope="col" className={th}>
                Answer
              </th>
              {names.map((name) => (
                <th key={name} scope="col" className={figureHeading}>
                  {name}
                </th>
              ))}
              <th scope="col" className={figureHeading}>
                Total
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-divider">
            {rows.map((row) => (
              <tr key={row.option}>
                <th scope="row" className={th}>
                  {answerWords(report.question, row.option)}
                </th>
                {row.cells.map((value, index) =>
                  cell(value, `${row.option}-${String(index)}`, row.total),
                )}
                {cell(row.total, `${row.option}-total`)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-divider bg-sunken/60">
              <th scope="row" className={th}>
                All answers
              </th>
              {totals.cells.map((value, index) =>
                cell(value, `total-${String(index)}`, totals.total),
              )}
              {cell(totals.total, 'total-total')}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="max-w-prose text-body text-muted">
        To keep people anonymous, we do not show groups smaller than {threshold}. A hidden figure is
        a group that small, or a larger one that would let a small one be worked out from the rest.
        {breakdown === 'outcome' &&
          ' An outcome with only a few people in it is counted with the next smallest, as other outcomes.'}
        {breakdown === 'stage_reached' &&
          ' Each application counts once, at the furthest stage it reached, and a stage with only a few people in it is counted with the next.'}
        {breakdown !== null && ' A percentage is the share of the people who gave that answer.'}
      </p>
      {breakdown === null ? (
        <MonitoringChart
          caption={`Total for each answer, ${version}`}
          rows={rows.map((row) => ({
            label: answerWords(report.question, row.option),
            total: row.total,
          }))}
        />
      ) : (
        <BreakdownChart
          caption={`Share of the people who gave each answer, ${version}`}
          panels={names.map((name, index) => ({
            name,
            rows: [
              ...rows.map((row) => ({
                label: answerWords(report.question, row.option),
                cell: row.cells[index] ?? { suppressed: true },
                total: row.total,
              })),
              {
                label: 'All answers',
                cell: totals.cells[index] ?? { suppressed: true },
                total: totals.total,
              },
            ],
          }))}
        />
      )}
    </div>
  );
}
