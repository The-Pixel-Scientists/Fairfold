// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  AccessAdvice,
  Button,
  buttonClassName,
  EmptyState,
  Link,
  PageHeading,
  useCan,
} from '@pixel-scientists/ui';
import type { ButtonVariant } from '@pixel-scientists/ui';
import { useState } from 'react';
import type { ReactNode } from 'react';

const advice = {
  'connect.proposals.decide':
    'Ask an administrator at your organisation to let you decide on changes agents propose.',
  'connect.clients.manage':
    'Ask an administrator at your organisation to give you access to the settings for agents.',
} as const;

/** The page for someone who holds `permission`. Anyone else is told so, under the page's own title. */
export function Gate({
  permission,
  title,
  children,
}: {
  permission: keyof typeof advice;
  title: string;
  children: ReactNode;
}) {
  if (useCan(permission)) return <div className="flex flex-col gap-stack">{children}</div>;
  return (
    <div className="flex flex-col gap-stack">
      <PageHeading>{title}</PageHeading>
      <EmptyState title="You cannot see this page">
        <AccessAdvice>{advice[permission]}</AccessAdvice>
      </EmptyState>
    </div>
  );
}

/** A link that looks like a button, for going to another page. */
export function LinkButton({
  to,
  variant = 'secondary',
  children,
}: {
  to: string;
  variant?: ButtonVariant;
  children: ReactNode;
}) {
  return (
    <Link to={to} className={buttonClassName(variant)}>
      {children}
    </Link>
  );
}

/** What a list has read so far, a page at a time. Give the list a new `key` when its filters change. */
export function useMore<Row>(
  first: { rows: readonly Row[]; next: string | null },
  read: (cursor: string) => Promise<{ rows: readonly Row[]; next: string | null }>,
) {
  const [page, setPage] = useState(first);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const more = async () => {
    if (page.next === null || loading) return;
    setLoading(true);
    setProblem(null);
    try {
      const next = await read(page.next);
      setPage((now) => ({ rows: [...now.rows, ...next.rows], next: next.next }));
    } catch (error) {
      setProblem(
        error instanceof ProblemError ? error.detail : 'We could not load more. Try again.',
      );
    } finally {
      setLoading(false);
    }
  };
  return {
    rows: page.rows,
    pager: (
      <>
        {problem !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {problem}
          </p>
        )}
        {page.next !== null && (
          <div>
            <Button
              aria-disabled={loading || undefined}
              onClick={() => {
                void more();
              }}
            >
              {loading ? 'Loading more' : 'Show more'}
            </Button>
          </div>
        )}
      </>
    ),
  };
}
