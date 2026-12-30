// SPDX-License-Identifier: AGPL-3.0-or-later

import { cx, DataTable, HeatTable, Link, useSort } from '@pixel-scientists/ui';
import type { Column, HeatRow } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { ApplicationPattern, ReviewerPattern, StagePatterns } from '../../contracts/index.ts';
import { submissionPath } from '../submissions/paths.ts';
import {
  adjustmentWords,
  criterionCells,
  differenceWords,
  isLevel,
  moveWords,
  placedIn,
  reviewedIn,
  reviewerCells,
} from './patterns.ts';
import type { PlacedApplication, Reading } from './patterns.ts';
import { countOf, formatInLine, nameOf, withheldWords } from './words.ts';

const rowOf = (application: ApplicationPattern, cells: HeatRow['cells']): HeatRow => ({
  key: application.submissionId,
  label: <Link to={submissionPath(application.submissionId)}>{application.organisation.name}</Link>,
  detail: application.withheld
    ? withheldWords(application.withheld)
    : `${String(application.submitted)} of ${countOf(application.assigned, 'review')}`,
  cells,
});

/** Applications by criterion: the mean of the reviewers' scores on each. */
export function CriterionMap({ stage }: { stage: StagePatterns }) {
  return (
    <HeatTable
      caption={`Mean score on each criterion at ${stage.stage.name}`}
      rowsAre="Application"
      columns={[
        ...stage.criteria.map((criterion) => ({
          key: criterion.id,
          label: criterion.label,
          detail: `Weight ${String(criterion.weight)}, ${String(criterion.scaleMin)} to ${String(criterion.scaleMax)}`,
        })),
        { key: 'mean', label: 'Mean total', detail: 'Weighted', plain: true },
      ]}
      rows={reviewedIn(stage).map((application) =>
        rowOf(application, criterionCells(stage, application)),
      )}
      scale={{ kind: 'one', min: 0, max: 1 }}
      words={{ low: 'Lowest score', high: 'Highest score' }}
      marked="Reviewers are more than half the scale apart"
    />
  );
}

const readings: readonly { value: Reading; label: string }[] = [
  { value: 'given', label: 'As given' },
  { value: 'adjusted', label: 'Adjusted' },
];

/** Applications by reviewer: every weighted total, as given or adjusted. */
export function ReviewerMap({ stage }: { stage: StagePatterns }) {
  const [chosen, setChosen] = useState<Reading>('given');
  const reading = stage.enough ? chosen : 'given';
  const { min, max } = stage.scale;
  return (
    <div className="flex flex-col gap-3">
      {stage.enough && (
        <div
          role="group"
          aria-label="Show totals"
          className="flex w-fit gap-1 rounded-md bg-sunken p-1"
        >
          {readings.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={reading === value}
              onClick={() => {
                setChosen(value);
              }}
              className={cx(
                'min-h-control rounded-sm px-4 text-body text-muted hover:text-ink',
                'aria-pressed:bg-surface aria-pressed:font-semibold aria-pressed:text-ink aria-pressed:outline aria-pressed:outline-edge',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <HeatTable
        caption={`Each reviewer's weighted total at ${stage.stage.name}, ${reading === 'adjusted' ? 'adjusted' : 'as given'}`}
        rowsAre="Application"
        columns={[
          ...stage.reviewers.map(({ reviewer, adjustment }) => ({
            key: reviewer.membershipId,
            label: nameOf(reviewer.name),
            ...(reading === 'adjusted'
              ? { detail: adjustment === null ? 'Not adjusted' : adjustmentWords(adjustment) }
              : {}),
          })),
          { key: 'mean', label: 'Mean', plain: true },
          { key: 'range', label: 'Range', detail: 'Highest less lowest', plain: true },
        ]}
        rows={reviewedIn(stage).map((application) =>
          rowOf(application, reviewerCells(stage, application, reading)),
        )}
        scale={{ kind: 'two', middle: 0, reach: Math.max(0.5, (max - min) * 0.375) }}
        words={{
          low: "Below the application's mean",
          high: 'Above it',
          middle: 'close to it',
        }}
      />
    </div>
  );
}

const reviewerKeys = {
  name: (row: ReviewerPattern) => nameOf(row.reviewer.name),
  reviews: (row: ReviewerPattern) => row.reviews,
  shared: (row: ReviewerPattern) => row.shared,
  difference: (row: ReviewerPattern) => row.difference ?? Number.NEGATIVE_INFINITY,
};

/** How high or low each reviewer marks beside the others who read the same applications. */
export function ReviewersTable({ stage }: { stage: StagePatterns }) {
  const { sort, setSort, sorted } = useSort(stage.reviewers, reviewerKeys);
  const columns: readonly Column<ReviewerPattern>[] = [
    {
      key: 'name',
      header: 'Reviewer',
      rowHeader: true,
      sortable: true,
      cell: ({ reviewer }) => (
        <span className="flex flex-col whitespace-normal">
          {nameOf(reviewer.name)}
          {isLevel(stage, reviewer.membershipId) && (
            <span className="text-sm font-normal text-muted">
              Gave every application the same total, which adjusting cannot mend
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'reviews',
      header: 'Reviews',
      align: 'end',
      sortable: true,
      cell: ({ reviews }) => reviews,
    },
    {
      key: 'shared',
      header: 'Shared',
      align: 'end',
      sortable: true,
      cell: ({ shared }) => shared,
    },
    {
      key: 'difference',
      header: 'Beside the others',
      align: 'end',
      sortable: true,
      cell: ({ difference }) =>
        difference === null ? (
          <span className="text-muted">Nothing shared</span>
        ) : (
          differenceWords(difference)
        ),
    },
    {
      key: 'adjustment',
      header: 'Adjustment to each total',
      align: 'end',
      cell: ({ adjustment, shared, difference }) =>
        adjustment === null ? (
          <span className="text-muted">
            {stage.tooMany
              ? 'Not worked out'
              : shared < stage.needs.shared
                ? 'Too few shared reviews'
                : 'Not enough scores yet'}
          </span>
        ) : (
          <span className="flex flex-col items-end">
            {adjustmentWords(adjustment)}
            <span className="text-sm text-muted">
              {adjustment === 0 && difference !== 0
                ? 'No more than chance would give'
                : `From ${countOf(shared, 'shared review')}`}
            </span>
          </span>
        ),
    },
  ];
  return (
    <DataTable
      caption={`How each reviewer marks at ${stage.stage.name}`}
      captionHidden
      columns={columns}
      rows={sorted}
      rowKey={({ reviewer }) => reviewer.membershipId}
      sort={sort}
      onSortChange={setSort}
    />
  );
}

const placeKeys = {
  organisation: (row: PlacedApplication) => row.application.organisation.name,
  // By place, as two means that look the same once rounded may not be.
  given: (row: PlacedApplication) => -row.place,
  adjusted: (row: PlacedApplication) => -row.adjustedPlace,
  change: (row: PlacedApplication) => row.place - row.adjustedPlace,
};

const withPlace = (score: number, place: number, about?: string) => (
  <span className="flex flex-col items-end">
    <span className="font-semibold">{formatInLine(score)}</span>
    <span className="text-sm text-muted">Place {place}</span>
    {about !== undefined && <span className="text-sm text-muted">{about}</span>}
  </span>
);

/** Each application's mean as given beside its adjusted one, and what that does to its place. */
export function PlacesTable({ stage }: { stage: StagePatterns }) {
  const { sort, setSort, sorted } = useSort(placedIn(stage), placeKeys);
  const columns: readonly Column<PlacedApplication>[] = [
    {
      key: 'organisation',
      header: 'Application',
      rowHeader: true,
      sortable: true,
      cell: ({ application }) => (
        <Link
          to={submissionPath(application.submissionId)}
          className="block min-w-40 whitespace-normal"
        >
          {application.organisation.name}
        </Link>
      ),
    },
    {
      key: 'given',
      header: 'Mean as given',
      align: 'end',
      sortable: true,
      cell: ({ mean, place }) => withPlace(mean, place),
    },
    {
      key: 'adjusted',
      header: 'Adjusted mean',
      align: 'end',
      sortable: true,
      cell: ({ application, adjusted, adjustedPlace }) =>
        withPlace(
          adjusted,
          adjustedPlace,
          application.reviews.length === 1 ? 'From one review' : undefined,
        ),
    },
    {
      key: 'change',
      header: 'Change of place',
      align: 'end',
      sortable: true,
      cell: (row) => (
        <span className={row.place === row.adjustedPlace ? 'text-muted' : 'font-medium text-ink'}>
          {moveWords(row)}
        </span>
      ),
    },
  ];
  return (
    <DataTable
      caption={`Means as given and adjusted at ${stage.stage.name}`}
      captionHidden
      columns={columns}
      rows={sorted}
      rowKey={({ application }) => application.submissionId}
      sort={sort}
      onSortChange={setSort}
    />
  );
}
