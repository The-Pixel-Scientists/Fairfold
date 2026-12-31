// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A vote's results, once the funder has published them: turnout, every
// submission's support, and which ones go forward.

import type { PublicVote } from '@pixel-scientists/grants/contracts';
import { ChartPanel, DataTable, HorizontalBars, Tag } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { formatNumber } from '@pixel-scientists/domain/platform';

interface Row {
  id: string;
  title: string;
  place: string;
  votes: number;
  score: number;
  goesForward: boolean;
  withdrawn: boolean;
}

const number = (value: number) => formatNumber(value);
const counted = (count: number, one: string) => `${number(count)} ${count === 1 ? one : `${one}s`}`;

export function Results({
  vote,
  results,
}: {
  vote: PublicVote;
  results: NonNullable<PublicVote['results']>;
}) {
  const ranked = vote.kind === 'ranked';
  const unit = ranked ? 'point' : 'vote';
  const options = new Map(vote.options.map((option) => [option.id, option]));
  const rows = results.options.map((result): Row => ({
    id: result.optionId,
    title: options.get(result.optionId)?.title ?? '',
    place: `${String(result.place)}${result.tied ? ' (tied)' : ''}`,
    votes: result.votes,
    score: result.score,
    goesForward: options.get(result.optionId)?.goesForward === true,
    withdrawn: options.get(result.optionId)?.withdrawn === true,
  }));
  const columns: readonly Column<Row>[] = [
    { key: 'title', header: 'On the ballot', rowHeader: true, cell: (row) => row.title },
    { key: 'place', header: 'Place', cell: (row) => row.place },
    ...(ranked
      ? [
          {
            key: 'score',
            header: 'Points',
            align: 'end' as const,
            cell: (row: Row) => number(row.score),
          },
        ]
      : []),
    { key: 'votes', header: 'Votes', align: 'end', cell: (row) => number(row.votes) },
    {
      key: 'forward',
      header: 'Goes forward',
      cell: (row) => (row.withdrawn ? 'No, withdrawn' : row.goesForward ? 'Yes' : 'No'),
    },
  ];
  const forward = rows.filter(({ goesForward }) => goesForward);
  const turnout =
    results.voters === 0
      ? ''
      : ` (${String(Math.round((results.ballots / results.voters) * 100))}%)`;
  return (
    <>
      <section aria-labelledby="goes-forward" className="flex flex-col gap-3">
        <h2 id="goes-forward" className="text-2xl font-semibold tracking-tight text-ink">
          What goes forward
        </h2>
        {forward.length === 0 ? (
          <p className="text-lg text-ink">None of them goes forward.</p>
        ) : (
          <ul className="flex list-disc flex-col gap-2 pl-6 text-lg font-medium text-ink">
            {forward.map(({ id, title }) => (
              <li key={id}>{title}</li>
            ))}
          </ul>
        )}
        {vote.outcomeNote !== null && vote.outcomeNote !== '' && (
          <p className="max-w-prose text-lg whitespace-pre-line text-ink">{vote.outcomeNote}</p>
        )}
      </section>
      <ChartPanel
        title="How people voted"
        takeaway={`${number(results.ballots)} voted, of the ${number(results.voters)} who could${turnout}.`}
        summary={`Bars for everything on the ballot. ${rows.map((row) => `${row.title}: ${counted(row.score, unit)}`).join('. ')}.`}
        footnote={
          ranked
            ? `A first choice earns ${counted(vote.maxChoices ?? 0, 'point')}, a second one fewer, and so on.`
            : undefined
        }
        numbers={
          <DataTable
            caption="How people voted, in numbers"
            captionHidden
            columns={columns}
            rows={rows}
            rowKey={(row) => row.id}
          />
        }
      >
        <HorizontalBars
          series={[{ name: ranked ? 'Points' : 'Votes', fill: 'fill-accent' }]}
          max={Math.max(1, ...rows.map(({ score }) => score))}
          rows={rows.map((row) => ({
            key: row.id,
            label: (
              <span className="flex flex-wrap items-center gap-2">
                {row.title}
                {row.goesForward && <Tag tone="success">Goes forward</Tag>}
                {row.withdrawn && <Tag tone="neutral">Withdrawn</Tag>}
              </span>
            ),
            values: [{ value: row.score, text: number(row.score) }],
          }))}
        />
      </ChartPanel>
    </>
  );
}
