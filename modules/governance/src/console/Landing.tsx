// SPDX-License-Identifier: AGPL-3.0-or-later

import { LoadingState, useCan } from '@pixel-scientists/ui';
import { lazy, Suspense } from 'react';

const Boards = lazy(() => import('./BoardsPage.tsx'));
const MemberHome = lazy(async () => ({ default: (await import('./MemberHome.tsx')).MemberHome }));

/**
 * The section's landing page: the groups and their meetings for those who
 * read governance records, and what is asked of them for everyone else. Its
 * code loads when the page first shows.
 */
export default function Landing() {
  const records = useCan('governance.records.read');
  return (
    <Suspense fallback={<LoadingState label="Loading Governance" />}>
      {records ? <Boards /> : <MemberHome />}
    </Suspense>
  );
}
