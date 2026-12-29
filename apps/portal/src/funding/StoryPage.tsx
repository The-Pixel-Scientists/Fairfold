// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One published story with its pictures: `/what-we-fund/stories/:storyId`.

import { useParams, useRecordTitle, useTenantDay } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { PublicRead } from '../browse/parts.tsx';
import { PageIntro } from '../PageColumn.tsx';
import { homeCrumb } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { FUNDED_STORIES_PATH, WHAT_WE_FUND_PATH } from '../paths.ts';
import { useTenantSlug } from '../tenant.ts';
import { StoryPicture } from './parts.tsx';
import { readStory } from './reads.ts';
import { dayWords } from './words.ts';

const crumbs = (heading: string, title: string) => [
  homeCrumb,
  { label: heading, to: WHAT_WE_FUND_PATH },
  { label: 'Stories', to: FUNDED_STORIES_PATH },
  { label: title },
];

export default function StoryPage() {
  const tenantDay = useTenantDay();
  const slug = useTenantSlug();
  const { storyId = '' } = useParams();
  const { read, retry } = useRead(useCallback(() => readStory(slug, storyId), [slug, storyId]));
  useRecordTitle(read.status === 'ready' ? read.data.story.title : undefined);
  return (
    <PublicRead
      title="Story"
      breadcrumbs={crumbs('What we fund', 'Story')}
      read={read}
      retry={retry}
      gone={{
        text: 'This story is not on this site now. It may have been taken down.',
        to: FUNDED_STORIES_PATH,
        link: 'See the stories',
      }}
    >
      {({ heading, story }) => (
        <>
          <PageIntro title={story.title} breadcrumbs={crumbs(heading, story.title)}>
            <p className="text-body text-muted">
              <time dateTime={story.publishedAt}>{dayWords(tenantDay(story.publishedAt))}</time>
            </p>
          </PageIntro>
          <p className="max-w-prose whitespace-pre-wrap text-lg text-ink [overflow-wrap:anywhere]">
            {story.body}
          </p>
          {story.pictures.map((picture) => (
            <figure key={picture.id} className="flex flex-col gap-2">
              <StoryPicture story={story} picture={picture} />
              {(picture.caption !== null || picture.credit !== null) && (
                <figcaption className="text-body text-muted [overflow-wrap:anywhere]">
                  {picture.caption}
                  {picture.caption !== null && picture.credit !== null && ' '}
                  {picture.credit !== null && `Picture: ${picture.credit}`}
                </figcaption>
              )}
            </figure>
          ))}
        </>
      )}
    </PublicRead>
  );
}
