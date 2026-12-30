// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the two public pages share: the frame, and what to show while the
// answer loads, when the funder or round is not found, and when it fails.

import { NotFoundPage, Button, Link, LoadingState, buttonLook } from '@pixel-scientists/ui';
import type { BreadcrumbItem } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { Screen } from '../auth/Screen.tsx';
import { useFunder } from '../funder.tsx';
import { PageColumn, PageIntro } from '../PageColumn.tsx';
import type { Read } from '../party/useRead.ts';

interface PublicReadProps<T> {
  /** The heading while the page loads or fails. */
  title: string;
  breadcrumbs: readonly BreadcrumbItem[];
  read: Read<T>;
  retry: () => void;
  /**
   * What a list shows when the API finds nothing for a funder it knows: the
   * public lists answer that the same way as a page that is not there.
   */
  none?: T;
  /**
   * What one record's page says when the API finds nothing for a funder it
   * knows, and the way on: a fund that has closed is the usual reason, and
   * "check for typing mistakes" is no help to someone who followed a link.
   */
  gone?: { text: string; to: string; link: string };
  children: (data: T) => ReactNode;
}

/**
 * A page read from a public route. Every not found looks the same, and says
 * nothing of the funder or the round asked for, unless the page has `none` or
 * `gone`, which say the same for every address under a funder that exists.
 */
export function PublicRead<T>({
  title,
  breadcrumbs,
  read,
  retry,
  none,
  gone,
  children,
}: PublicReadProps<T>) {
  const funderKnown = useFunder()?.status === 'ready';
  const empty = funderKnown ? none : undefined;
  const closed = funderKnown && none === undefined ? gone : undefined;
  return (
    <Screen kind="open">
      <PageColumn>
        {read.status === 'ready' && children(read.data)}
        {read.status === 'loading' && (
          <>
            <PageIntro title={title} breadcrumbs={breadcrumbs} />
            <LoadingState label="Loading" />
          </>
        )}
        {read.status === 'failed' && read.missing && closed !== undefined && (
          <>
            <PageIntro title={title} breadcrumbs={breadcrumbs}>
              <p>{closed.text}</p>
            </PageIntro>
            <div>
              <Link to={closed.to} {...buttonLook('secondary', 'w-full sm:w-auto')}>
                {closed.link}
              </Link>
            </div>
          </>
        )}
        {read.status === 'failed' &&
          read.missing &&
          closed === undefined &&
          (empty === undefined ? <NotFoundPage /> : children(empty))}
        {read.status === 'failed' && !read.missing && (
          <>
            <PageIntro title={title} breadcrumbs={breadcrumbs}>
              <p>
                {read.limited ??
                  'We could not load this page. Check that you are online, then try again.'}
              </p>
            </PageIntro>
            <div>
              <Button variant="primary" className="w-full sm:w-auto" onClick={retry}>
                Try again
              </Button>
            </div>
          </>
        )}
      </PageColumn>
    </Screen>
  );
}
