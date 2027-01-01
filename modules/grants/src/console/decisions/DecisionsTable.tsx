// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatMoney, formatNumber } from '@pixel-scientists/domain/platform';
import { Button, DataTable, Link, useSort } from '@pixel-scientists/ui';
import type { Column, RowSelection } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import type { DecisionRow } from '../../contracts/index.ts';
import { withheldWords } from '../assessment/words.ts';
import { submissionPath } from '../submissions/paths.ts';
import { beforeChangeWords, countOf, saidWords, whenDecidedWords } from './totals.ts';
import { Missing, OutcomeTag, ReleaseState } from './words.tsx';

const isReleased = (row: DecisionRow) => (row.decision?.releasedAt ?? null) !== null;

const twoPlaces = (score: number) =>
  formatNumber(score, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** What a column sorts by. A submission with no score or amount sorts below those with one. */
const sortKeys = {
  organisation: (row: DecisionRow) => row.organisation.name,
  score: (row: DecisionRow) => row.meanScore ?? -1,
  adjusted: (row: DecisionRow) => row.adjustedScore ?? -1,
  outcome: (row: DecisionRow) => row.decision?.outcome ?? '',
  amount: (row: DecisionRow) =>
    (row.decision?.amountNow ?? row.decision?.amount)?.amountMinor ?? -1,
  release: (row: DecisionRow) => (isReleased(row) ? 1 : 0),
};

export interface DecisionsTableProps {
  rows: readonly DecisionRow[];
  /** Whether the round uses adjusted scores and has enough to work them out, so they get a column beside the scores given. */
  adjusted: boolean;
  selection: RowSelection<DecisionRow>;
  /** Shown when the filter leaves no rows. */
  empty: ReactNode;
  onRecord: (row: DecisionRow) => void;
  onPreview: (row: DecisionRow) => void;
  onHelp: () => void;
}

/** A round's submissions with their scores and decisions, in the order the API gave them until a heading is pressed. */
export function DecisionsTable({
  rows,
  adjusted,
  selection,
  empty,
  onRecord,
  onPreview,
  onHelp,
}: DecisionsTableProps) {
  const { sort, setSort, sorted } = useSort(rows, sortKeys);

  const columns: readonly Column<DecisionRow>[] = [
    {
      key: 'organisation',
      header: 'Organisation',
      rowHeader: true,
      sortable: true,
      cell: (row) => (
        <span className="flex min-w-40 max-w-80 flex-col wrap-anywhere whitespace-normal">
          <Link to={submissionPath(row.submissionId)}>{row.organisation.name}</Link>
          <span className="text-sm font-normal text-muted">{row.stage.name}</span>
          {row.sameNumber && (
            <span className="text-sm font-normal text-warning">
              Same number as {row.sameNumber.map(({ name }) => name).join(', ')}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'score',
      header: adjusted ? 'Mean score as given' : 'Mean score',
      align: 'end',
      sortable: true,
      cell: (row) =>
        row.withheld ? (
          <Missing>{withheldWords(row.withheld)}</Missing>
        ) : row.meanScore === null ? (
          <Missing>No reviews yet</Missing>
        ) : (
          <span className="flex flex-col items-end">
            <span>{twoPlaces(row.meanScore)}</span>
            <span className="text-sm text-muted">{countOf(row.reviews, 'review')}</span>
            {row.whenDecided && (
              <span className="text-sm text-warning">{whenDecidedWords(row.whenDecided)}</span>
            )}
            {(row.reviewsBeforeChange ?? 0) > 0 && (
              <span className="text-sm text-warning">
                {beforeChangeWords(row.reviewsBeforeChange ?? 0, row.reviews)}
              </span>
            )}
          </span>
        ),
    },
    ...(adjusted
      ? [
          {
            key: 'adjusted',
            header: 'Adjusted score',
            align: 'end',
            sortable: true,
            cell: (row: DecisionRow) =>
              row.withheld || (row.adjustedScore ?? null) === null ? (
                <Missing>{row.withheld ? 'Hidden' : 'None'}</Missing>
              ) : (
                <span className="flex flex-col items-end">
                  <span className="font-semibold">{twoPlaces(row.adjustedScore ?? 0)}</span>
                  {row.reviews === 1 && <span className="text-sm text-muted">From one review</span>}
                </span>
              ),
          } as const,
        ]
      : []),
    {
      key: 'outcome',
      header: 'Outcome',
      sortable: true,
      cell: (row) => (
        <span className="flex flex-col items-start gap-1">
          <OutcomeTag decision={row.decision} />
          {saidWords(row.decision) !== '' && (
            <span className="text-sm text-muted">{saidWords(row.decision)}</span>
          )}
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      sortable: true,
      cell: (row) => (
        <>
          {row.decision?.amount ? (
            formatMoney(row.decision.amountNow ?? row.decision.amount)
          ) : (
            <Missing>No amount</Missing>
          )}
          {row.decision?.amount && row.decision.amountNow && (
            <span className="block text-sm text-muted">
              First awarded {formatMoney(row.decision.amount)}
            </span>
          )}
          {row.offerWithdrawn && (
            <span className="block text-sm text-muted">Offer withdrawn, so not counted</span>
          )}
          {row.decision?.overScheduled && (
            <span className="block text-sm text-danger">
              {formatMoney(row.decision.overScheduled)} scheduled
            </span>
          )}
        </>
      ),
    },
    {
      key: 'release',
      header: 'Release',
      sortable: true,
      cell: (row) => <ReleaseState row={row} />,
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      cell: (row) => (
        <span className="flex justify-end gap-2">
          {!isReleased(row) && (
            <Button
              onClick={() => {
                onRecord(row);
              }}
            >
              {row.decision ? 'Change decision' : 'Record decision'}
              <span className="sr-only"> for {row.organisation.name}</span>
            </Button>
          )}
          {row.decision && (
            <Button
              onClick={() => {
                onPreview(row);
              }}
            >
              Preview email<span className="sr-only"> for {row.organisation.name}</span>
            </Button>
          )}
        </span>
      ),
    },
  ];

  return (
    <DataTable
      caption="Submissions and their decisions"
      captionHidden
      columns={columns}
      rows={sorted}
      rowKey={(row) => row.submissionId}
      sort={sort}
      onSortChange={setSort}
      selection={selection}
      onOpenRow={(row) => {
        if (!isReleased(row)) onRecord(row);
      }}
      onHelp={onHelp}
      empty={empty}
    />
  );
}
