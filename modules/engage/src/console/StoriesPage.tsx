// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  Tag,
  useCan,
  useListView,
  useTenantTimeZone,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { csvMoment, formatNumber } from '@pixel-scientists/domain/platform';

import type { StorySummary } from '../contracts/index.ts';
import { loadStories } from './loaders.ts';
import { Gate, LinkButton, None, EngageSections } from './Page.tsx';
import { ENGAGE_PATH, NEW_STORY_PATH, storyPath } from './paths.ts';
import { formatMoment, storyStateWords } from './words.ts';

const columns: readonly Column<StorySummary>[] = [
  {
    key: 'title',
    header: 'Story',
    rowHeader: true,
    sortable: true,
    cell: (row) => (
      <span className="flex min-w-48 max-w-96 wrap-anywhere whitespace-normal">
        <Link to={storyPath(row.id)}>{row.title}</Link>
      </span>
    ),
  },
  {
    key: 'state',
    header: 'Status',
    cell: (row) => (
      <Tag tone={storyStateWords[row.state].tone}>{storyStateWords[row.state].label}</Tag>
    ),
  },
  {
    key: 'consent',
    header: 'Consent',
    cell: (row) =>
      row.people === 0 ? (
        <None words="No one recorded yet" />
      ) : (
        `${formatNumber(row.consenting)} of ${formatNumber(row.people)} agreed`
      ),
  },
  {
    key: 'published',
    header: 'Published',
    sortable: true,
    cell: (row) =>
      row.publishedAt === null ? <None words="Not published" /> : formatMoment(row.publishedAt),
  },
];

const states = Object.keys(storyStateWords) as StorySummary['state'][];

/** Whether everyone in a story agrees, someone does not, or nobody is recorded. */
function consentOf(row: StorySummary): 'all' | 'some' | 'none' {
  if (row.people === 0) return 'none';
  return row.consenting === row.people ? 'all' : 'some';
}

function StoryList({ stories }: { stories: readonly StorySummary[] }) {
  const timeZone = useTenantTimeZone();
  const view = useListView({
    list: 'stories',
    noun: { one: 'story', other: 'stories' },
    rows: stories,
    search: { label: 'Story', text: (row) => row.title },
    filters: [
      {
        key: 'status',
        label: 'Status',
        all: 'Every status',
        options: states.map((state) => ({ value: state, label: storyStateWords[state].label })),
        matches: (row, value) => row.state === value,
      },
      {
        key: 'consent',
        label: 'Consent',
        all: 'Any',
        options: [
          { value: 'all', label: 'Everyone agreed' },
          { value: 'some', label: 'Someone has not' },
          { value: 'none', label: 'No one recorded' },
        ],
        matches: (row, value) => consentOf(row) === value,
      },
    ],
    sorts: {
      title: (row) => row.title,
      published: (row) => row.publishedAt ?? '',
    },
    csv: [
      { header: 'Story', value: (row) => row.title },
      { header: 'Status', value: (row) => storyStateWords[row.state].label },
      { header: 'People recorded', value: (row) => row.people },
      { header: 'People who agree now', value: (row) => row.consenting },
      {
        header: 'Published',
        value: (row) => (row.publishedAt === null ? '' : csvMoment(row.publishedAt, timeZone)),
      },
      {
        header: 'Taken down',
        value: (row) => (row.withdrawnAt === null ? '' : csvMoment(row.withdrawnAt, timeZone)),
      },
      { header: 'Last changed', value: (row) => csvMoment(row.updatedAt, timeZone) },
    ],
  });
  return (
    <div className="flex flex-col gap-4">
      {view.toolbar}
      <DataTable
        caption="Stories"
        captionHidden
        columns={columns}
        rows={view.rows}
        rowKey={(row) => row.id}
        sort={view.sort}
        onSortChange={view.onSortChange}
        empty={<p className="text-body text-muted">No stories match.</p>}
      />
      {view.pager}
    </div>
  );
}

function Stories() {
  const { state, retry } = useLoad(loadStories);
  const manage = useCan('engage.stories.manage');
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Communications', to: ENGAGE_PATH }, { label: 'Stories' }]}
        title="Stories"
        description="A story tells people about work you fund. It is published only once everyone in it has agreed, and it comes down as soon as anyone withdraws."
        actions={
          manage && (
            <LinkButton to={NEW_STORY_PATH} variant="primary">
              New story
            </LinkButton>
          )
        }
      >
        <EngageSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading stories" retry={retry}>
        {({ stories, truncated }) =>
          stories.length === 0 ? (
            <EmptyState
              title="No stories yet"
              action={manage && <LinkButton to={NEW_STORY_PATH}>Write a story</LinkButton>}
            >
              <p>
                {manage
                  ? 'Write a draft, record the consent of each person in it, then publish it.'
                  : 'Nothing has been written yet. Stories appear here once someone who can write them starts one.'}
              </p>
            </EmptyState>
          ) : (
            <>
              {truncated === true && (
                <Notice tone="warning" title="Only the newest stories are listed">
                  There are more than {formatNumber(stories.length)} stories. The list and its
                  download hold the {formatNumber(stories.length)} written most recently.
                </Notice>
              )}
              <StoryList stories={stories} />
            </>
          )
        }
      </WhenLoaded>
    </>
  );
}

/** The funder's stories, newest first. */
export default function StoriesPage() {
  return (
    <Gate permission="engage.mailings.read" title="Stories">
      <Stories />
    </Gate>
  );
}
