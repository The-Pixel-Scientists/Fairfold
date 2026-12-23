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
import { formatNumber } from '@pixel-scientists/domain/platform';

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
    cell: (row) => (
      <span className="flex min-w-48 max-w-96 whitespace-normal">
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
    cell: (row) =>
      row.publishedAt === null ? <None words="Not published" /> : formatMoment(row.publishedAt),
  },
];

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
        {({ stories }) =>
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
            <DataTable
              caption="Stories"
              captionHidden
              columns={columns}
              rows={stories}
              rowKey={(row) => row.id}
            />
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
