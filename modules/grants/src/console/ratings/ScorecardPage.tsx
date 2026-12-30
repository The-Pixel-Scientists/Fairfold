// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every programme side by side (ADR 0127): how many live grants are red,
// amber and green, a line of rated figures for each programme, what the
// checks find and where, and the grants to look at first. Every figure opens
// the grants behind it.

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  buttonClassName,
  DataTable,
  EmptyState,
  HeatTable,
  Link,
  PageHeader,
  Panel,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, HeatCell, SortState } from '@pixel-scientists/ui';
import { counted, percent } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { ratingChecks, scorecardMeasures } from '../../contracts/index.ts';
import type { Scorecard, ScorecardRow } from '../../contracts/index.ts';
import { pounds } from '../finance/drafts.ts';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { loadScorecards } from './loaders.ts';
import { MeasureCell } from './MeasureCell.tsx';
import { CountLink, Headline, LookFirst, MonthsPanel } from './parts.tsx';
import { programmeScorecardPath, RATING_RULES_PATH, useGrantsBehind } from './paths.ts';
import { RatingKey, RatingMark, RatingTag } from './RatingTag.tsx';
import { checksTakeaway, shownRatings, sortProgrammes, type ProgrammeSort } from './words.ts';

const TITLE = 'Scorecard';

const fills = {
  red: 'bg-(--rating-red)',
  amber: 'bg-(--rating-amber)',
  green: 'bg-(--rating-green)',
  none: 'bg-divider',
} as const;

/** One programme's grants as a bar in parts, with each part's count under it. */
export function RatingsBar({
  row: { counts, id: programmeId, title },
}: {
  row: Pick<ScorecardRow, 'counts' | 'id' | 'title'>;
}) {
  const behind = useGrantsBehind();
  const parts = shownRatings.filter((rating) => counts[rating] > 0);
  return (
    <span className="flex min-w-36 flex-col gap-1.5 print:min-w-24">
      <span aria-hidden="true" className="flex h-2.5 gap-0.5 print:[print-color-adjust:exact]">
        {parts.map((rating) => (
          <span
            key={rating}
            className={`min-w-1 rounded-xs ${fills[rating]}`}
            style={{ flexGrow: counts[rating], flexBasis: 0 }}
          />
        ))}
      </span>
      <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm tabular-nums">
        {parts.map((rating) => (
          <span key={rating} className="inline-flex items-center gap-1">
            <RatingMark rating={rating} />
            <CountLink
              count={counts[rating]}
              to={behind({ status: 'live', rating }, programmeId)}
              what={`${rating === 'none' ? 'not rated' : rating}, ${title}`}
            />
          </span>
        ))}
      </span>
    </span>
  );
}

/** A programme's name, which opens its own scorecard for those who may read its applications. */
function ProgrammeName({ row }: { row: ScorecardRow }) {
  const opens = useCan('grants.applications.read');
  return row.id === null || !opens ? (
    row.title
  ) : (
    <Link to={programmeScorecardPath(row.id)}>{row.title}</Link>
  );
}

function programmeColumns({ all, currency }: Scorecard): readonly Column<ScorecardRow>[] {
  return [
    {
      key: 'programme',
      header: 'Programme',
      rowHeader: true,
      sortable: true,
      cell: (row) => (
        <span className="block max-w-48 min-w-32 whitespace-normal print:min-w-24 wrap-anywhere">
          <ProgrammeName row={row} />
          <span className="block text-sm font-normal text-muted">
            {pounds(row.awardedMinor, currency)}, {percent(row.paidMinor, row.awardedMinor, '0%')}{' '}
            paid
          </span>
        </span>
      ),
    },
    {
      key: 'rating',
      header: 'Rating',
      sortable: true,
      cell: (row) => <RatingTag rating={row.rating} />,
    },
    {
      key: 'live',
      header: 'Live grants',
      sortable: true,
      cell: (row) => <RatingsBar row={row} />,
    },
    ...all.measures.map(({ measure }) => ({
      key: measure,
      header: scorecardMeasures[measure].short,
      cell: (row: ScorecardRow) => {
        const result = row.measures.find((one) => one.measure === measure);
        return (
          result && (
            <span className="block max-w-36 min-w-24 whitespace-normal print:min-w-16 wrap-anywhere">
              <MeasureCell result={result} programmeId={row.id} programme={row.title} />
            </span>
          )
        );
      },
    })),
  ];
}

function ProgrammesPanel({ scorecard }: { scorecard: Scorecard }) {
  const { all, programmes } = scorecard;
  const opens = useCan('grants.applications.read');
  const [sort, setSort] = useState<{ key: ProgrammeSort; direction: SortState['direction'] }>({
    key: 'rating',
    direction: 'ascending',
  });
  const rows = sortProgrammes(programmes, sort);
  return (
    <Panel title="Each programme">
      <div className="-mt-2 flex flex-col gap-2">
        <p className="max-w-prose text-body text-ink">
          A programme is as red as its reddest figure.{' '}
          {opens
            ? 'Open a figure to see the grants behind it.'
            : 'Open a count of grants to see how each one is doing.'}{' '}
          An earlier figure is worked out from your records as they are today.
        </p>
        <RatingKey none={all.counts.none > 0} />
      </div>
      <DataTable
        caption="Each programme with a live grant, and every programme together"
        captionHidden
        columns={programmeColumns(scorecard)}
        rows={rows.length > 1 ? [...rows, all] : rows}
        rowKey={({ id }) => id ?? 'all'}
        sort={sort}
        onSortChange={({ key, direction }) => {
          setSort({ key: key as ProgrammeSort, direction });
        }}
      />
    </Panel>
  );
}

/** The share of the grants checked that is as strong as the colour gets. */
const STRONGEST = 0.5;

function heatCells(row: ScorecardRow, behind: ReturnType<typeof useGrantsBehind>): HeatCell[] {
  return row.checks.map(({ check, checked, amber, red }) => {
    const found = amber + red;
    if (checked === 0) return { value: null, text: 'Nothing to check' };
    const to = found === 0 ? null : behind({ status: 'live', check }, row.id);
    const text = `${formatNumber(found)} of ${formatNumber(checked)}`;
    return {
      // None is no colour at all, so that one in a hundred still shows.
      value: found === 0 ? null : found / checked,
      text,
      name: `${text}, ${ratingChecks[check].label}, ${row.title}`,
      ...(to !== null && { to }),
    };
  });
}

function ChecksPanel({ scorecard: { all, programmes } }: { scorecard: Scorecard }) {
  const behind = useGrantsBehind();
  return (
    <Panel title="Where grants are off track">
      <p className="-mt-2 max-w-prose text-body text-ink">{checksTakeaway(all)}</p>
      <HeatTable
        caption="Live grants that each check finds red or amber, for each programme"
        rowsAre="Programme"
        columns={all.checks.map(({ check }) => ({ key: check, label: ratingChecks[check].label }))}
        rows={[...programmes, ...(programmes.length > 1 ? [all] : [])].map((row) => ({
          key: row.id ?? 'all',
          label: <ProgrammeName row={row} />,
          detail: counted(row.live, 'live grant', 'live grants'),
          cells: heatCells(row, behind),
        }))}
        scale={{ kind: 'one', min: 0, max: STRONGEST }}
        words={{ low: 'Few of those checked', high: 'Half or more' }}
      />
      <p className="text-sm text-muted">
        Each cell is the grants red or amber on that check, of those with something to check. A
        grant can be in more than one column, and a rating set by hand changes none of them.
      </p>
    </Panel>
  );
}

function Loaded({ scorecard }: { scorecard: Scorecard }) {
  // The list of the reddest grants is read from the register, with a link to each.
  const opens = useCan('grants.applications.read');
  if (scorecard.all.live === 0) {
    return (
      <EmptyState title="No grants are live" headingLevel="h2">
        <p>
          A programme shows here once one of its grants is live: its decision is sent, and its
          agreement is accepted if it has one.
        </p>
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <Headline scorecard={scorecard} />
      <ProgrammesPanel scorecard={scorecard} />
      <ChecksPanel scorecard={scorecard} />
      {opens && <LookFirst row={scorecard.all} />}
      <MonthsPanel months={scorecard.months} />
    </div>
  );
}

function ScorecardDetail() {
  const { state, retry } = useLoad(loadScorecards);
  const canManage = useCan('grants.programmes.manage');
  return (
    <>
      <PageHeader
        title={TITLE}
        description="How your live grants and programmes are doing today, rated from their own records."
        actions={
          canManage && (
            <Link to={RATING_RULES_PATH} className={`${buttonClassName('secondary')} print:hidden`}>
              Set the thresholds
            </Link>
          )
        }
      />
      <WhenLoaded state={state} label="Loading the scorecard" retry={retry}>
        {(scorecard) => <Loaded scorecard={scorecard} />}
      </WhenLoaded>
    </>
  );
}

/** Every programme's scorecard, for anyone who may see how live grants are doing. */
export default function ScorecardPage() {
  return (
    <ReadPage title={TITLE} permission="grants.progress.read">
      <ScorecardDetail />
    </ReadPage>
  );
}
