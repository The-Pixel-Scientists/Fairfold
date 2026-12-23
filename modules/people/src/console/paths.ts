// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Step } from '../contracts/index.ts';

export const RECRUITMENT_PATH = '/recruitment';
export const VACANCIES_PATH = '/recruitment/vacancies';
export const NEW_VACANCY_PATH = '/recruitment/vacancies/new';
export const CANDIDATES_PATH = '/recruitment/candidates';
export const NEW_CANDIDATE_PATH = '/recruitment/candidates/new';
export const SCORING_PATH = '/recruitment/scoring';
export const INTERVIEWS_PATH = '/recruitment/interviews';
export const FIGURES_PATH = '/recruitment/figures';
export const RECRUITMENT_SETTINGS_PATH = '/recruitment/settings';

export const vacancyPath = (id: string) => `${VACANCIES_PATH}/${id}`;
export const editVacancyPath = (id: string) => `${vacancyPath(id)}/edit`;
export const candidatePath = (id: string) => `${CANDIDATES_PATH}/${id}`;
export const candidatesOf = (vacancyId: string, stageId?: string) =>
  `${CANDIDATES_PATH}?vacancy=${vacancyId}${stageId === undefined ? '' : `&stage=${stageId}`}`;
export const scorePath = (candidateId: string, step: Step) =>
  `${SCORING_PATH}/${candidateId}?step=${step}`;

/** Other tools' pages, which the console serves beside these. */
export const crmPersonPath = (personId: string) => `/crm/people/${personId}`;
export const formPath = (formId: string) => `/forms/${formId}`;
