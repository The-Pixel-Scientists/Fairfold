// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every story on the funder's public page: `/what-we-fund/stories`.

import { useSearch } from '@pixel-scientists/ui';
import type { SearchSchema } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { PublicRead } from '../browse/parts.tsx';
import { PageIntro } from '../PageColumn.tsx';
import { homeCrumb } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { FUNDED_STORIES_PATH, WHAT_WE_FUND_PATH } from '../paths.ts';
import { useTenantSlug } from '../tenant.ts';
import { Pages, StoryCard } from './parts.tsx';
import { readStories } from './reads.ts';

const TITLE = 'Stories';
/** Stories on a page, as the API sends them. */
const PER_PAGE = 12;

const pageSchema: SearchSchema<number> = {
  safeParse(input) {
    const page = Number((input as Record<string, unknown>)['page']);
    return { success: true, data: Number.isInteger(page) && page >= 1 && page <= 5000 ? page : 1 };
  },
};

const crumbs = (heading: string) => [
  homeCrumb,
  { label: heading, to: WHAT_WE_FUND_PATH },
  { label: TITLE },
];

export default function StoriesPage() {
  const slug = useTenantSlug();
  const parsed = useSearch(pageSchema);
  const page = parsed.success ? parsed.data : 1;
  const { read, retry } = useRead(useCallback(() => readStories(slug, page), [slug, page]));
  return (
    <PublicRead title={TITLE} breadcrumbs={crumbs('What we fund')} read={read} retry={retry}>
      {({ heading, found, stories }) => (
        <>
          <PageIntro title={TITLE} breadcrumbs={crumbs(heading)} />
          {stories.length === 0 ? (
            <p className="text-body text-ink">There are no stories to read yet.</p>
          ) : (
            <ul role="list" className="flex flex-col gap-4">
              {stories.map((story) => (
                <StoryCard key={story.id} story={story} heading="h2" />
              ))}
            </ul>
          )}
          <Pages
            label="Pages of stories"
            page={page}
            pages={Math.ceil(found / PER_PAGE)}
            toPage={(next) =>
              next === 1 ? FUNDED_STORIES_PATH : `${FUNDED_STORIES_PATH}?page=${String(next)}`
            }
          />
        </>
      )}
    </PublicRead>
  );
}
