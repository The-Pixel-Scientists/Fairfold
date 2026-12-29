// SPDX-License-Identifier: AGPL-3.0-or-later

import { AccessAdvice, EmptyState, PageHeading, useCan } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

/** The page for someone who can read submissions. Anyone else is told so, under the page's own title. */
export function ReadPage({
  title,
  what = 'this page',
  children,
}: {
  title: string;
  /** What the page shows, for "You cannot view submissions". */
  what?: string;
  children: ReactNode;
}) {
  if (useCan('grants.applications.read')) {
    return <div className="flex flex-col gap-stack">{children}</div>;
  }
  return (
    <div className="flex flex-col gap-stack">
      <PageHeading>{title}</PageHeading>
      <EmptyState title={`You cannot view ${what}`}>
        <AccessAdvice />
      </EmptyState>
    </div>
  );
}
