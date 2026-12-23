// SPDX-License-Identifier: AGPL-3.0-or-later

import { LoadingState } from '@pixel-scientists/ui';
import { lazy, Suspense } from 'react';

const Field = lazy(() => import('./FieldPage.tsx'));

/** The section's landing page. Its code loads when the page first shows. */
export default function Landing() {
  return (
    <Suspense fallback={<LoadingState label="Loading Field App" />}>
      <Field />
    </Suspense>
  );
}
