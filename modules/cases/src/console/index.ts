// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Case Management's staff screens (ADR 0081): what needs doing, the cases a
// member can open, one page for each, the figures, and how the
// organisation has set it up.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  ALL_CASES_PATH,
  ASSESSMENTS_PATH,
  CASE_SETTINGS_PATH,
  CASES_PATH,
  FIGURES_PATH,
  LOOK_UP_PATH,
  NEW_CASE_PATH,
  REFERRALS_PATH,
  SERVICES_PATH,
} from './paths.ts';

const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

/** Titles name the kind of page and never whose case it is: a title is kept in the browser's history. */
export const casesConsoleRoutes: readonly RouteDefinition[] = [
  { path: ALL_CASES_PATH, title: 'Cases', load: () => import('./AllCasesPage.tsx') },
  { path: NEW_CASE_PATH, title: 'New referral', load: () => import('./NewCasePage.tsx') },
  {
    path: REFERRALS_PATH,
    title: 'Referrals from forms',
    load: () => import('./ReferralsPage.tsx'),
  },
  { path: FIGURES_PATH, title: 'Case figures', load: () => import('./FiguresPage.tsx') },
  { path: LOOK_UP_PATH, title: 'Find a restricted case', load: () => import('./LookUpPage.tsx') },
  {
    path: CASE_SETTINGS_PATH,
    title: 'Case Management settings',
    load: () => import('./setup/ListsPage.tsx'),
  },
  { path: SERVICES_PATH, title: 'Services', load: () => import('./setup/ServicesPage.tsx') },
  {
    path: ASSESSMENTS_PATH,
    title: 'Assessments',
    load: () => import('./setup/AssessmentsPage.tsx'),
  },
  {
    path: `${ASSESSMENTS_PATH}/:formId`,
    title: 'Assessment questions',
    params: ids,
    load: () => import('./setup/AssessmentDesignPage.tsx'),
  },
  {
    path: `${CASES_PATH}/:caseId`,
    title: 'Case',
    params: ids,
    load: () => import('./case/CasePage.tsx'),
  },
  {
    path: `${CASES_PATH}/:caseId/assessments/:assessmentId`,
    title: 'Assessment',
    params: ids,
    load: () => import('./case/AssessmentPage.tsx'),
  },
  {
    path: `${CASES_PATH}/:caseId/copy`,
    title: 'Copy of a case',
    params: ids,
    load: () => import('./case/CopyPage.tsx'),
  },
];

export { default } from './Landing.tsx';
export { FiguresExtensions } from './extensions.tsx';
export type { FiguresExtension, FiguresPartProps } from './extensions.tsx';
