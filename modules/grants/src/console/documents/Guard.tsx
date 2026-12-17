// SPDX-License-Identifier: AGPL-3.0-or-later

import { EmptyState, PageHeading, useCan } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

/** A documents page, for a member who may manage documents. Anyone else is told so under the page's title. */
export function DocumentsGuard({ title, children }: { title: string; children: ReactNode }) {
  if (useCan('grants.documents.manage')) {
    return <div className="flex flex-col gap-stack">{children}</div>;
  }
  return (
    <div className="flex flex-col gap-stack">
      <PageHeading>{title}</PageHeading>
      <EmptyState title="You cannot manage documents">
        <p>Ask an administrator at your funder to give you access.</p>
      </EmptyState>
    </div>
  );
}
