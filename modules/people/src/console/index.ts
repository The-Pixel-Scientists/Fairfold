// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people module's staff screens. The console opens `/recruitment` with
// the default export, a page that loads when someone first opens the
// section; `peopleConsoleRoutes` adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  CANDIDATES_PATH,
  FIGURES_PATH,
  INTERVIEWS_PATH,
  NEW_CANDIDATE_PATH,
  NEW_VACANCY_PATH,
  RECRUITMENT_SETTINGS_PATH,
  SCORING_PATH,
  VACANCIES_PATH,
} from './paths.ts';

/** Only real ids are the addresses of records, so `/recruitment/vacancies/new` and typing mistakes never reach them. */
const params: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const peopleConsoleRoutes: readonly RouteDefinition[] = [
  { path: VACANCIES_PATH, title: 'Vacancies', load: () => import('./VacanciesPage.tsx') },
  { path: NEW_VACANCY_PATH, title: 'Make a vacancy', load: () => import('./NewVacancyPage.tsx') },
  {
    path: `${VACANCIES_PATH}/:vacancyId`,
    title: 'Vacancy',
    params,
    load: () => import('./VacancyPage.tsx'),
  },
  {
    path: `${VACANCIES_PATH}/:vacancyId/edit`,
    title: 'Change a vacancy',
    named: true,
    params,
    load: () => import('./EditVacancyPage.tsx'),
  },
  { path: CANDIDATES_PATH, title: 'Candidates', load: () => import('./CandidatesPage.tsx') },
  {
    path: NEW_CANDIDATE_PATH,
    title: 'Add a candidate',
    load: () => import('./NewCandidatePage.tsx'),
  },
  {
    path: `${CANDIDATES_PATH}/:candidateId`,
    title: 'Candidate',
    params,
    load: () => import('./CandidatePage.tsx'),
  },
  {
    path: SCORING_PATH,
    title: 'Candidates to score',
    load: () => import('./MyScoringPage.tsx'),
  },
  {
    path: `${SCORING_PATH}/:candidateId`,
    title: 'Score a candidate',
    params,
    load: () => import('./ScorePage.tsx'),
  },
  { path: INTERVIEWS_PATH, title: 'Interviews', load: () => import('./InterviewsPage.tsx') },
  { path: FIGURES_PATH, title: 'Recruitment figures', load: () => import('./FiguresPage.tsx') },
  {
    path: RECRUITMENT_SETTINGS_PATH,
    title: 'Recruitment settings',
    load: () => import('./SettingsPage.tsx'),
  },
];

export { default } from './Landing.tsx';
export { PersonRecruitmentPanel } from './PersonPanel.tsx';
