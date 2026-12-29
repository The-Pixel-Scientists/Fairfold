// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reviewer workload (issue 182): each reviewer's assigned, submitted, open
// and overdue reviews across rounds, the most overdue first, with how their
// scores sit against others' on the same submissions. Each round links to
// its reviewers and its reminders, where the automatic chasers for overdue
// reviews are set.

import { call } from '@pixel-scientists/domain/api';
import {
  DataTable,
  EmptyState,
  Link,
  NotFoundPage,
  Notice,
  PageHeader,
  Stats,
  Tag,
  WhenLoaded,
  useCan,
  useLoad,
  useListView,
} from '@pixel-scientists/ui';
import type { Column, TagTone } from '@pixel-scientists/ui';

import { getReviewerWorkload } from '../../contracts/index.ts';
import type { ReviewerLoad, ReviewerWorkload } from '../../contracts/index.ts';
import { remindersPath } from '../programme/paths.ts';
import { reviewersPath, spreadPath } from './paths.ts';

/** A round by its programme and title, since two programmes' rounds can share a title. */
const roundName = (round: { programmeTitle: string; roundTitle: string }): string =>
  `${round.programmeTitle}, ${round.roundTitle}`;

/** A reviewer scoring this far from others, as a share of the scale, is called out. */
const NOTABLE = 10;

const load = () => call(getReviewerWorkload, { query: {} });
const none = () => Promise.resolve(null);

const nameOf = (load: ReviewerLoad) => load.reviewer.name ?? 'Member with no name on record';

function tendency(load: ReviewerLoad): { text: string; tone: TagTone } | null {
  if (load.difference === null) return null;
  if (load.difference >= NOTABLE) {
    return { text: `Scores higher by ${String(load.difference)}%`, tone: 'warning' };
  }
  if (load.difference <= -NOTABLE) {
    return { text: `Scores lower by ${String(-load.difference)}%`, tone: 'warning' };
  }
  return { text: 'In line with others', tone: 'success' };
}

const days = (n: number) => `${String(n)} ${n === 1 ? 'day' : 'days'}`;

function Workload({ workload }: { workload: ReviewerWorkload }) {
  const { reviewers, leftOut = 0 } = workload;
  const total = (pick: (load: ReviewerLoad) => number) =>
    reviewers.reduce((sum, load) => sum + pick(load), 0);
  const overdue = total((load) => load.overdue);

  const columns: readonly Column<ReviewerLoad>[] = [
    {
      key: 'reviewer',
      header: 'Reviewer',
      rowHeader: true,
      sortable: true,
      cell: (load) => (
        <span className="flex flex-col gap-1">
          <span>{nameOf(load)}</span>
          <span className="text-sm text-muted">
            {load.rounds.length === 1 ? '1 round' : `${String(load.rounds.length)} rounds`}
          </span>
        </span>
      ),
    },
    {
      key: 'progress',
      header: 'Done',
      sortable: true,
      cell: (load) => `${String(load.submitted)} of ${String(load.assigned)}`,
    },
    {
      key: 'overdue',
      header: 'Overdue',
      sortable: true,
      cell: (load) =>
        load.overdue === 0 ? (
          <span className="text-muted">None</span>
        ) : (
          <span className="flex flex-col gap-1">
            <Tag tone="danger">{`${String(load.overdue)} overdue`}</Tag>
            {load.oldestOverdueDays !== null && (
              <span className="text-sm text-muted">Oldest {days(load.oldestOverdueDays)} late</span>
            )}
          </span>
        ),
    },
    {
      key: 'scores',
      header: 'Scores against others',
      cell: (load) => {
        const said = tendency(load);
        return said === null ? (
          <span className="text-muted">Nothing to compare yet</span>
        ) : (
          <span className="flex flex-col gap-1">
            <Tag tone={said.tone}>{said.text}</Tag>
            <span className="text-sm text-muted">
              {`Over ${String(load.compared)} shared ${load.compared === 1 ? 'review' : 'reviews'}`}
            </span>
          </span>
        );
      },
    },
    {
      key: 'rounds',
      header: 'By round',
      cell: (load) => (
        <ul className="flex flex-col gap-1">
          {load.rounds.map((round) => (
            <li key={round.roundId}>
              <Link to={reviewersPath(round.roundId)}>{roundName(round)}</Link>
              <span className="text-sm text-muted">
                {`: ${String(round.submitted)} of ${String(round.assigned)} done`}
                {round.overdue > 0 ? `, ${String(round.overdue)} overdue` : ''}
              </span>
            </li>
          ))}
        </ul>
      ),
    },
  ];

  const roundsHeld = [
    ...new Map(
      reviewers.flatMap((load) => load.rounds.map((round) => [round.roundId, roundName(round)])),
    ),
  ].sort((a, b) => a[1].localeCompare(b[1]));

  const view = useListView({
    list: 'reviewer_workload',
    noun: { one: 'reviewer', other: 'reviewers' },
    fileName: 'reviewer-workload',
    rows: reviewers,
    search: { label: 'Reviewer', text: nameOf },
    filters: [
      {
        key: 'state',
        label: 'Show',
        all: 'Every reviewer',
        options: [
          { value: 'overdue', label: 'With overdue reviews' },
          { value: 'open', label: 'With open reviews' },
          { value: 'apart', label: 'Scoring apart from others' },
        ],
        matches: (load, value) =>
          value === 'overdue'
            ? load.overdue > 0
            : value === 'open'
              ? load.open > 0
              : load.difference !== null && Math.abs(load.difference) >= NOTABLE,
      },
      {
        key: 'round',
        label: 'Round',
        all: 'Any round',
        options: roundsHeld.map(([value, label]) => ({ value, label })),
        matches: (load, value) => load.rounds.some((round) => round.roundId === value),
      },
    ],
    sorts: {
      reviewer: nameOf,
      progress: (load) => (load.assigned === 0 ? 1 : load.submitted / load.assigned),
      overdue: (load) => load.overdue,
    },
    csv: [
      { header: 'Reviewer', value: nameOf },
      { header: 'Assigned', value: (load) => String(load.assigned) },
      { header: 'Submitted', value: (load) => String(load.submitted) },
      { header: 'Open', value: (load) => String(load.open) },
      { header: 'Overdue', value: (load) => String(load.overdue) },
      { header: 'Conflicts declared', value: (load) => String(load.conflicted) },
      {
        // A file goes on without the page's notice, so its heading says the same.
        header:
          leftOut === 0
            ? 'Difference from others (% of scale)'
            : 'Difference from others, without scores hidden from me (% of scale)',
        value: (load) => (load.difference === null ? '' : String(load.difference)),
      },
    ],
  });

  const next = reviewers.find((load) => load.overdue > 0);
  const chaseRound = next?.rounds.find((round) => round.overdue > 0);

  return (
    <div className="flex flex-col gap-stack">
      <Stats
        label="Reviews across rounds"
        items={[
          { label: 'Reviewers', value: String(reviewers.length) },
          { label: 'Open reviews', value: String(total((load) => load.open)) },
          {
            label: 'Overdue',
            value: String(overdue),
            detail: overdue === 0 ? 'Nothing is late.' : 'Past their stage’s review date.',
          },
          { label: 'Submitted', value: String(total((load) => load.submitted)) },
        ]}
      />
      {leftOut > 0 && (
        <Notice icon="lock" tone="info" title="Some scores are left out of the comparison">
          {leftOut === 1 ? 'One application is' : `${String(leftOut)} applications are`} hidden from
          you, because you have still to review {leftOut === 1 ? 'it' : 'them'} or you declared a
          conflict. A colleague may see slightly different figures.
        </Notice>
      )}
      {next !== undefined && chaseRound !== undefined && (
        <p className="text-body text-ink">
          Next: {nameOf(next)} has {String(next.overdue)} overdue in{' '}
          <Link to={reviewersPath(chaseRound.roundId)}>{roundName(chaseRound)}</Link>. Chasers for
          overdue reviews go out as each round&apos;s{' '}
          <Link to={remindersPath(chaseRound.roundId)}>reminders</Link> are set; compare scores on
          its <Link to={spreadPath(chaseRound.roundId)}>score spread</Link>.
        </p>
      )}
      <section className="flex flex-col gap-3">
        {reviewers.length > 0 && view.toolbar}
        <DataTable
          caption="Reviewers, those with overdue reviews first"
          captionHidden
          columns={columns}
          rows={view.rows}
          rowKey={(load) => load.reviewer.membershipId}
          sort={view.sort}
          onSortChange={view.onSortChange}
          empty={
            reviewers.length === 0 ? (
              <EmptyState title="No reviews assigned yet" headingLevel="h2">
                <p>Once a round assigns reviews, each reviewer&apos;s load shows here.</p>
              </EmptyState>
            ) : (
              <p className="text-body text-muted">No reviewers match.</p>
            )
          }
        />
        {view.pager}
      </section>
      <p className="text-sm text-muted">
        Scores against others compares each submitted review with the other reviews of the same
        submission at the same stage, as a share of the rubric&apos;s scale. Ten per cent or more
        either way is called out.
      </p>
    </div>
  );
}

/** Every reviewer's load across rounds. */
export default function WorkloadPage() {
  const may = useCan('grants.reviews.assign');
  const { state, retry } = useLoad(may ? load : none);
  if (!may) return <NotFoundPage />;
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Reviewer workload"
        description="Each reviewer's reviews across rounds, the most overdue first, and how their scores sit against others'."
      />
      <WhenLoaded state={state} label="Loading reviewer workload" retry={retry}>
        {(workload) => (workload === null ? null : <Workload workload={workload} />)}
      </WhenLoaded>
    </div>
  );
}
