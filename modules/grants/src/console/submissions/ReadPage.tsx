// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Permission } from '@pixel-scientists/domain/platform';
import { AccessAdvice, EmptyState, PageHeading, useCan } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

/** The page for someone who can read submissions, or who holds the page's own permission. Anyone else is told so, under the page's own title. */
export function ReadPage({
  title,
  what = 'this page',
  permission = 'grants.applications.read',
  children,
}: {
  title: string;
  /** What the page shows, for "You cannot view submissions". */
  what?: string;
  permission?: Permission;
  children: ReactNode;
}) {
  if (useCan(permission)) {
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
