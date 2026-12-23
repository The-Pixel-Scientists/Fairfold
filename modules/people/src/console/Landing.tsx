// SPDX-License-Identifier: AGPL-3.0-or-later

import { LoadingState, useCan } from '@pixel-scientists/ui';
import { lazy, Suspense } from 'react';

const Overview = lazy(() => import('./OverviewPage.tsx'));
const MyScoring = lazy(() => import('./MyScoringPage.tsx'));

/**
 * The section's landing page. Someone who only sits on panels lands on what
 * they have to score. Its code loads when the page first shows.
 */
export default function Landing() {
  const read = useCan('people.vacancies.read');
  const score = useCan('people.panel.score');
  return (
    <Suspense fallback={<LoadingState label="Loading recruitment" />}>
      {!read && score ? <MyScoring /> : <Overview />}
    </Suspense>
  );
}
