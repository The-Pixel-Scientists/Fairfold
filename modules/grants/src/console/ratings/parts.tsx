// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the scorecard of every programme and the scorecard of one share: the
// headline, the ratings month by month and the grants to look at first.

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  ChartPanel,
  DataTable,
  EmptyState,
  Link,
  MonthColumns,
  Notice,
  Panel,
  Stats,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { longMonth, percent, shortMonth } from '@pixel-scientists/ui/tool';
import type { ReactNode } from 'react';

import type { GrantRow, Scorecard, ScorecardRow } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { pounds } from '../finance/drafts.ts';
import { grantPath } from '../finance/paths.ts';
import { useCaseOfficerWord } from '../wording.ts';
import { loadReddest } from './loaders.ts';
import { grantsBehind, useGrantsBehind } from './paths.ts';
import { RatingMark, ratingName, RatingTag } from './RatingTag.tsx';
import { liveIn, monthsTakeaway, shownRatings, sinceLastMonth } from './words.ts';

/** A count that opens the grants it counts; nought opens nothing. */
export function CountLink({
  count,
  to,
  what,
}: {
  count: number;
  /** Null where this person may not open them. */
  to: string | null;
  what: string;
}) {
  if (count === 0) return <>0</>;
  const said = (
    <>
      {formatNumber(count)} <span className="sr-only">{what}</span>
    </>
  );
  return to === null ? said : <Link to={to}>{said}</Link>;
}

/** How many live grants there are, and how many have each rating, beside the end of last month. */
export function Headline({ scorecard }: { scorecard: Scorecard }) {
  const { all: row, months, currency, missingRates } = scorecard;
  const behind = useGrantsBehind();
  const rated = shownRatings.filter((rating) => rating !== 'none' || row.counts.none > 0);
  return (
    <>
      {missingRates.length > 0 && (
        <Notice tone="warning" title="Some grants are left out of these amounts">
          No exchange rate is recorded yet for {missingRates.join(', ')}, so grants in{' '}
          {missingRates.length === 1 ? 'it' : 'them'} are counted here, and their amounts are not.
          Record a rate in Settings, Currencies.
        </Notice>
      )}
      <Stats
        label="Live grants by rating"
        items={[
          {
            label: 'Live grants',
            value: (
              <CountLink
                count={row.live}
                to={behind({ status: 'live' }, row.id)}
                what="live grants"
              />
            ),
            detail: `${pounds(row.awardedMinor, currency)} awarded, ${percent(row.paidMinor, row.awardedMinor, '0%')} paid`,
          },
          ...rated.map((rating) => ({
            label: ratingName(rating),
            value: (
              <span className="inline-flex items-center gap-2">
                <RatingMark rating={rating} />
                <CountLink
                  count={row.counts[rating]}
                  to={behind({ status: 'live', rating }, row.id)}
                  what={rating === 'none' ? 'grants not rated' : `grants rated ${rating}`}
                />
              </span>
            ),
            detail:
              rating === 'none'
                ? 'Nothing on them to check yet'
                : sinceLastMonth(row.counts[rating], months, rating),
          })),
        ]}
      />
    </>
  );
}

type Month = Scorecard['months'][number];

const monthColumns: readonly Column<Month>[] = [
  { key: 'day', header: 'As of', rowHeader: true, cell: ({ day }) => formatDate(day) },
  { key: 'live', header: 'Live', align: 'end', cell: (row) => formatNumber(liveIn(row)) },
  ...shownRatings.map((rating) => ({
    key: rating,
    header: ratingName(rating),
    align: 'end' as const,
    cell: (row: Month) => formatNumber(row[rating]),
  })),
];

const monthOf = ({ day }: Month) => day.slice(0, 7);

/** How many grants were red and amber at each month's end, and are today. */
export function MonthsPanel({ months }: { months: Scorecard['months'] }) {
  return (
    <ChartPanel
      title="Grants off track, month by month"
      takeaway={monthsTakeaway(months)}
      footnote="Each column is how things stood at the end of the month, and the last one is today. Past months are worked out from your records as they are today, by the thresholds you have now, so putting a record right can change them."
      numbers={
        <DataTable
          caption="Live grants by rating at the end of each month"
          captionHidden
          columns={monthColumns}
          rows={months}
          rowKey={({ day }) => day}
        />
      }
    >
      <MonthColumns
        title="Red and amber grants"
        series={[
          { key: 'red', label: 'Red', tone: 'red' },
          { key: 'amber', label: 'Amber', tone: 'amber' },
        ]}
        columns={months.map((month) => ({
          month: monthOf(month),
          values: { red: month.red, amber: month.amber },
        }))}
        format={formatNumber}
        whole
        formatMonth={shortMonth}
        nameMonth={longMonth}
      />
    </ChartPanel>
  );
}

const wrap = 'block min-w-40 max-w-72 whitespace-normal wrap-anywhere';

/** Why a grant is rated as it is, one reason to a line. */
export const Reasons = ({ reasons }: { reasons: readonly string[] }): ReactNode => (
  <span className="block min-w-40 max-w-80 whitespace-normal wrap-anywhere">
    {reasons.map((reason) => (
      <span key={reason} className="block">
        {reason}
      </span>
    ))}
  </span>
);

const MOST_SHOWN = 8;

/** The reddest live grants, each with why, and the way to the rest. */
export function LookFirst({ row }: { row: ScorecardRow }) {
  const officer = useCaseOfficerWord();
  const { state, retry } = useLoad(loadReddest, row.id ?? '');
  const off = row.counts.red + row.counts.amber;
  const columns: readonly Column<GrantRow>[] = [
    {
      key: 'organisation',
      header: 'Grantee',
      rowHeader: true,
      cell: ({ id, organisation, programme, round }) => (
        <span className={wrap}>
          <Link to={grantPath(id)}>
            {organisation.name === '' ? 'Unnamed organisation' : organisation.name}
          </Link>
          <span className="block text-sm font-normal text-muted">
            {row.id === null ? `${programme.title}, ${round.title}` : round.title}
          </span>
        </span>
      ),
    },
    {
      key: 'rating',
      header: 'Rating',
      cell: ({ rating }) => <RatingTag rating={rating?.rating ?? null} byHand={rating?.byHand} />,
    },
    {
      key: 'why',
      header: 'Why',
      cell: ({ rating }) => <Reasons reasons={rating?.reasons ?? []} />,
    },
    {
      key: 'officer',
      header: officer,
      cell: (grant) =>
        grant.officer === null ? (
          <span className="text-muted">Nobody yet</span>
        ) : (
          (grant.officer.name ?? 'Unnamed member')
        ),
    },
  ];
  return (
    <Panel
      title="Look at these first"
      actions={
        off > MOST_SHOWN ? (
          <Link to={grantsBehind({ status: 'live', sort: 'rating' }, row.id)}>
            Every live grant, reddest first
          </Link>
        ) : undefined
      }
    >
      {off === 0 ? (
        <EmptyState title="Nothing is red or amber" headingLevel="h3">
          <p>Grants show here, reddest first, when a check finds something late or off plan.</p>
        </EmptyState>
      ) : (
        <WhenLoaded state={state} label="Loading the grants" retry={retry}>
          {({ grants }) => (
            <DataTable
              caption="The reddest live grants"
              captionHidden
              columns={columns}
              rows={grants
                .filter(({ rating }) => rating?.rating === 'red' || rating?.rating === 'amber')
                .slice(0, MOST_SHOWN)}
              rowKey={({ id }) => id}
            />
          )}
        </WhenLoaded>
      )}
    </Panel>
  );
}
