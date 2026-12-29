// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { count, LinkButton } from '@pixel-scientists/ui/tool';

import { formatDay, formatDevelopmentYear } from '../contracts/index.ts';
import type { ReviewSummary } from '../contracts/index.ts';
import { DevelopmentNav } from './development.tsx';
import { loadReviews } from './loaders.ts';
import { Gate } from './Page.tsx';
import { NEW_REVIEW_PATH, reviewPath } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';

const columns: readonly Column<ReviewSummary>[] = [
  {
    key: 'title',
    header: 'Review',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-72 min-w-32 wrap-anywhere whitespace-normal">
        <Link to={reviewPath(row.id)}>{row.title}</Link>
        <span className="block text-sm text-muted">
          {`Of ${formatDevelopmentYear(row.startsOn, row.endsOn)}`}
        </span>
      </span>
    ),
  },
  {
    key: 'state',
    header: 'Where it stands',
    cell: (row) =>
      row.closed ? (
        <Tag tone="neutral">Closed</Tag>
      ) : row.toCheck > 0 ? (
        <Tag tone="warning">{`${count(row.toCheck)} to check`}</Tag>
      ) : row.waiting > 0 ? (
        <Tag tone="info">Waiting for members</Tag>
      ) : (
        <Tag tone="success">Ready to close</Tag>
      ),
  },
  { key: 'reply', header: 'Reply by', cell: (row) => formatDay(row.replyBy) },
  { key: 'sampled', header: 'Members', align: 'end', cell: (row) => count(row.sampled) },
  { key: 'met', header: 'Met', align: 'end', cell: (row) => count(row.met) },
  { key: 'notMet', header: 'Not met', align: 'end', cell: (row) => count(row.notMet) },
  { key: 'excused', header: 'Excused', align: 'end', cell: (row) => count(row.excused) },
];

function Body() {
  const review = useCan('membership.development.manage');
  const { state, retry } = useLoad(loadReviews);
  return (
    <WhenLoaded state={state} label="Loading reviews" retry={retry}>
      {({ reviews }) => (
        <DataTable
          caption="Reviews of professional development, newest first"
          captionHidden
          columns={columns}
          rows={reviews}
          rowKey={(row) => row.id}
          empty={
            <EmptyState
              title="No reviews yet"
              action={
                review && (
                  <LinkButton to={NEW_REVIEW_PATH} variant="primary">
                    Start a review
                  </LinkButton>
                )
              }
            >
              <p>
                Pick members at random, ask them for their record of a year, and say whether each
                has met what you ask for.
              </p>
            </EmptyState>
          }
        />
      )}
    </WhenLoaded>
  );
}

export default function ReviewsPage() {
  const review = useCan('membership.development.manage');
  return (
    <Gate permission="membership.development.read" title="Reviews">
      <PageHeader
        title="Reviews of professional development"
        description="Members picked at random, and whether each one’s record met what you ask for."
        actions={review && <LinkButton to={NEW_REVIEW_PATH}>Start a review</LinkButton>}
      >
        <SectionNav />
      </PageHeader>
      <DevelopmentNav />
      <Body />
    </Gate>
  );
}
