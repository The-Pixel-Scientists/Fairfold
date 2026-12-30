// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatNumber } from '@pixel-scientists/domain/platform';
import { ChartPanel, DataTable, HorizontalBars, Stats } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { DecisionTimes } from '../../contracts/index.ts';
import { bandRows, daysWords, decisionTakeaway, percent } from './dashboards.ts';

type Band = ReturnType<typeof bandRows>[number];

const columns = (decided: number): readonly Column<Band>[] => [
  { key: 'band', header: 'From sent to decided', rowHeader: true, cell: (row) => row.label },
  {
    key: 'decided',
    header: 'Applications',
    align: 'end',
    cell: (row) => formatNumber(row.decided),
  },
  { key: 'share', header: 'Share', align: 'end', cell: (row) => percent(row.decided, decided) },
];

/** How long applicants wait for a decision, in a round or across a programme. */
export function DecisionTimesPanel({ times }: { times: DecisionTimes }) {
  if (times.decided + times.waiting === 0) return null;
  const rows = bandRows(times);
  return (
    <ChartPanel
      title="How long decisions take"
      takeaway={decisionTakeaway(times)}
      footnote="Counted from the day an application is sent to the day its decision is recorded, weekends included. Withdrawn applications are left out."
      numbers={
        <DataTable
          caption="Decisions by how long they took"
          captionHidden
          columns={columns(times.decided)}
          rows={rows}
          rowKey={(row) => row.label}
        />
      }
    >
      <div className="flex flex-col gap-5">
        <Stats
          label="Time to a decision"
          items={[
            {
              label: 'Half decided within',
              value: daysWords(times.medianDays),
              detail: `${formatNumber(times.decided)} decided`,
            },
            times.mostDays === null
              ? { label: 'Longest took', value: daysWords(times.longestDays) }
              : {
                  label: 'Nine in ten within',
                  value: daysWords(times.mostDays),
                  detail: `${daysWords(times.longestDays)} at the longest`,
                },
            {
              label: 'Half told within',
              value: daysWords(times.toldMedianDays),
              detail: times.told === 0 ? 'Nobody told yet' : `${formatNumber(times.told)} told`,
            },
            {
              label: 'Still waiting',
              value: formatNumber(times.waiting),
              detail:
                times.longestWaitDays === null
                  ? undefined
                  : `${daysWords(times.longestWaitDays)} at the longest`,
            },
          ]}
        />
        {times.decided > 0 && (
          <div
            role="img"
            aria-label={`Bars for how long decisions took. ${rows
              .map((row) => `${row.label}: ${formatNumber(row.decided)}`)
              .join('. ')}.`}
          >
            <HorizontalBars
              series={[{ name: 'Applications', fill: 'fill-accent' }]}
              max={Math.max(1, ...rows.map((row) => row.decided))}
              rows={rows.map((row) => ({
                key: row.label,
                label: row.label,
                values: [{ value: row.decided, text: formatNumber(row.decided) }],
              }))}
            />
          </div>
        )}
      </div>
    </ChartPanel>
  );
}
