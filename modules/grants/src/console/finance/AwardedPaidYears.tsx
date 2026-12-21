// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What was awarded and paid each of the funder's financial years (#349),
// named as its accounts name them, as paired bars with the
// numbers in a table beside them: on a programme's dashboard, on the grants
// register and on Home (#281). Awards count in the year of the decision and
// payments in the year they were paid, so a year can pay out more than it
// awarded.

import { ChartPanel, DataTable, HorizontalBars } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

/** One financial year's figures, in minor units of one currency. */
export interface YearFigures {
  readonly year: number;
  /** "2025/26", or "2026" for a year from January. */
  readonly name: string;
  readonly awarded: number;
  readonly awardedMinor: number;
  readonly paidMinor: number;
}

export interface AwardedPaidYearsProps {
  readonly years: readonly YearFigures[];
  /** Formats an amount in minor units, such as £12,500. */
  readonly money: (minor: number) => string;
  /** Who did the awarding, for the sentence that leads the chart: "the programme", "you". */
  readonly who: string;
  readonly title?: string;
  /** The title's heading level, h3 inside a section of its own. */
  readonly headingLevel?: 'h2' | 'h3';
}

export function AwardedPaidYears({
  years,
  money,
  who,
  title = 'Awarded and paid each year',
  headingLevel,
}: AwardedPaidYearsProps) {
  if (years.length === 0) return null;
  const max = Math.max(1, ...years.map((row) => Math.max(row.awardedMinor, row.paidMinor)));
  const latest = years.at(-1);
  const columns: readonly Column<YearFigures>[] = [
    { key: 'year', header: 'Year', rowHeader: true, cell: (row) => row.name },
    { key: 'grants', header: 'Grants made', align: 'end', cell: (row) => row.awarded },
    { key: 'awarded', header: 'Awarded', align: 'end', cell: (row) => money(row.awardedMinor) },
    { key: 'paid', header: 'Paid', align: 'end', cell: (row) => money(row.paidMinor) },
  ];
  return (
    <ChartPanel
      title={title}
      headingLevel={headingLevel}
      takeaway={
        latest === undefined
          ? ''
          : `In ${latest.name} ${who} awarded ${money(latest.awardedMinor)} and paid ${money(latest.paidMinor)}.`
      }
      summary={`Paired bars for ${String(years.length)} ${years.length === 1 ? 'year' : 'years'}. ${years
        .map(
          (row) => `${row.name}: ${money(row.awardedMinor)} awarded, ${money(row.paidMinor)} paid`,
        )
        .join('. ')}.`}
      footnote="Awards count in the year of the decision and payments in the year they were paid, so a year can pay out more than it awarded."
      numbers={
        <DataTable
          caption={`${title}, in numbers`}
          captionHidden
          columns={columns}
          rows={years}
          rowKey={(row) => String(row.year)}
        />
      }
    >
      <HorizontalBars
        series={[
          { name: 'Awarded', fill: 'fill-edge' },
          { name: 'Paid', fill: 'fill-accent' },
        ]}
        max={max}
        rows={years.map((row) => ({
          key: String(row.year),
          label: (
            <>
              <span className="font-medium">{row.name}</span>
              <span className="block text-sm text-muted tabular-nums">
                {`${String(row.awarded)} ${row.awarded === 1 ? 'grant' : 'grants'}`}
              </span>
            </>
          ),
          values: [
            { value: row.awardedMinor, text: money(row.awardedMinor) },
            { value: row.paidMinor, text: money(row.paidMinor) },
          ],
        }))}
      />
    </ChartPanel>
  );
}
