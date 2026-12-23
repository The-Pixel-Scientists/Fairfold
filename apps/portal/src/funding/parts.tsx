// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PublicStory } from '@pixel-scientists/engage/contracts';
import { Link, buttonClassName, cx } from '@pixel-scientists/ui';

import { useTenantSlug } from '../tenant.ts';
import { fundedStoryPath } from '../paths.ts';
import { pictureSource } from './reads.ts';
import { dayWords } from './words.ts';

/** The first words of a story, up to the end of a word. */
export function opening(body: string, most = 180): string {
  const line = body.replace(/\s+/g, ' ').trim();
  if (line.length <= most) return line;
  const cut = line.slice(0, most);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 1))}…`;
}

export function StoryPicture({
  story,
  picture,
  className,
}: {
  story: PublicStory;
  picture: PublicStory['pictures'][number];
  className?: string;
}) {
  const slug = useTenantSlug();
  return (
    <img
      src={pictureSource(slug, story.id, picture.id)}
      alt={picture.altText}
      loading="lazy"
      className={cx('w-full rounded-md', className)}
    />
  );
}

/** A story on a list: its first picture, how it starts, and the way to the rest. */
export function StoryCard({ story, heading }: { story: PublicStory; heading: 'h2' | 'h3' }) {
  const Heading = heading;
  const [picture] = story.pictures;
  return (
    <li className="flex flex-col gap-4 rounded-lg border border-divider bg-surface p-5 shadow-(--shadow-raised) sm:p-6">
      {picture !== undefined && (
        <StoryPicture story={story} picture={picture} className="max-h-80 object-cover" />
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm text-muted">
          <time dateTime={story.publishedAt}>{dayWords(story.publishedAt)}</time>
        </p>
        <Heading className="text-lg font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">
          {story.title}
        </Heading>
        <p className="max-w-prose text-body text-ink [overflow-wrap:anywhere]">
          {opening(story.body)}
        </p>
      </div>
      <div>
        <Link
          to={fundedStoryPath(story.id)}
          className={buttonClassName('secondary', 'w-full sm:w-auto')}
        >
          <span>
            Read the story<span className="sr-only">: {story.title}</span>
          </span>
        </Link>
      </div>
    </li>
  );
}

/** The ways to the page before and the page after, or nothing when there is one page. */
export function Pages({
  label,
  page,
  pages,
  toPage,
}: {
  /** What the pages are of, such as "Pages of awards". */
  label: string;
  page: number;
  pages: number;
  toPage: (page: number) => string;
}) {
  if (pages <= 1) return null;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-3">
      {page > 1 && (
        <Link to={toPage(page - 1)} className={buttonClassName('secondary')}>
          Newer
        </Link>
      )}
      <p className="text-body text-muted">
        Page {String(page)} of {String(pages)}
      </p>
      {page < pages && (
        <Link to={toPage(page + 1)} className={buttonClassName('secondary')}>
          Older
        </Link>
      )}
    </nav>
  );
}
