// SPDX-License-Identifier: AGPL-3.0-or-later

import { ChartPanel, DataTable, HorizontalBars } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { VoteDetail } from '../../contracts/index.ts';
import { countOf, formatDate } from '../assessment/words.ts';
import { number, share } from './words.ts';

interface Bar {
  readonly key: string;
  readonly label: string;
  readonly ballots: number;
}

/** Past this many days a bar for each is too many to read, so the chart groups them by week. */
const MOST_DAYS = 14;
const DAY = 24 * 60 * 60 * 1000;

/** Every day from the first ballot to the last, with noughts for the quiet ones, or weeks once there are many. */
export function turnoutBars(days: VoteDetail['turnout']): Bar[] {
  const [first] = days;
  const last = days.at(-1);
  if (first === undefined || last === undefined) return [];
  const cast = new Map(days.map(({ day, ballots }) => [day, ballots]));
  const start = Date.parse(first.day);
  const count = Math.round((Date.parse(last.day) - start) / DAY) + 1;
  const every = Array.from({ length: count }, (_, at) => {
    const day = new Date(start + at * DAY).toISOString().slice(0, 10);
    return { key: day, label: formatDate(day), ballots: cast.get(day) ?? 0 };
  });
  if (count <= MOST_DAYS) return every;
  return Array.from({ length: Math.ceil(count / 7) }, (_, week) => {
    const part = every.slice(week * 7, week * 7 + 7);
    const from = part[0];
    return {
      key: from?.key ?? '',
      label: `Week of ${from?.label ?? ''}`,
      ballots: part.reduce((sum, { ballots }) => sum + ballots, 0),
    };
  });
}

const columns: readonly Column<VoteDetail['turnout'][number]>[] = [
  { key: 'day', header: 'Day', rowHeader: true, cell: (row) => formatDate(row.day) },
  { key: 'ballots', header: 'Ballots', align: 'end', cell: (row) => number(row.ballots) },
];

export function TurnoutPanel({ vote }: { vote: VoteDetail }) {
  const total = vote.turnout.reduce((sum, { ballots }) => sum + ballots, 0);
  if (total === 0) {
    return (
      <p className="text-body text-muted">
        {vote.state === 'draft' || vote.state === 'upcoming'
          ? 'Ballots cast each day show here once voting opens.'
          : 'No ballots have been cast.'}
      </p>
    );
  }
  const bars = turnoutBars(vote.turnout);
  const weekly = bars[0]?.label.startsWith('Week') === true;
  return (
    <ChartPanel
      title={weekly ? 'Ballots cast each week' : 'Ballots cast each day'}
      takeaway={`${countOf(total, 'ballot')} so far, from ${countOf(vote.register.voters, 'voter')} on the register (${share(total, vote.register.voters)}).`}
      summary={`Bars for each ${weekly ? 'week' : 'day'}. ${bars.map(({ label, ballots }) => `${label}: ${number(ballots)}`).join('. ')}.`}
      numbers={
        <DataTable
          caption="Ballots cast each day"
          captionHidden
          columns={columns}
          rows={vote.turnout}
          rowKey={(row) => row.day}
        />
      }
    >
      <HorizontalBars
        series={[{ name: 'Ballots', fill: 'fill-accent' }]}
        max={Math.max(1, ...bars.map(({ ballots }) => ballots))}
        rows={bars.map(({ key, label, ballots }) => ({
          key,
          label,
          values: [{ value: ballots, text: number(ballots) }],
        }))}
      />
    </ChartPanel>
  );
}
