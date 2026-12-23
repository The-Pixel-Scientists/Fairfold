// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Someone's own job applications, for people who sign in. The adverts are in
// the main bundle, with the portal's other open pages (App.tsx).

import type { RouteDefinition } from '@pixel-scientists/ui';

import { hasId } from '../params.ts';
import {
  JOB_APPLICATIONS_PATH,
  JOB_APPLICATION_PATH,
  JOB_APPLY_PATH,
  JOB_EQUALITY_PATH,
} from '../paths.ts';

export const jobRoutes: readonly RouteDefinition[] = [
  {
    path: JOB_APPLICATIONS_PATH,
    title: 'Job applications',
    load: () => import('./ApplicationsPage.tsx'),
  },
  {
    path: JOB_APPLY_PATH,
    title: 'Apply for a job',
    params: hasId('vacancyId'),
    load: () => import('./ApplyPage.tsx'),
  },
  {
    path: JOB_APPLICATION_PATH,
    title: 'Your job application',
    params: hasId('candidateId'),
    load: () => import('./ApplicationPage.tsx'),
  },
  {
    path: JOB_EQUALITY_PATH,
    title: 'Equality monitoring',
    params: hasId('candidateId'),
    load: () => import('./EqualityPage.tsx'),
  },
];
