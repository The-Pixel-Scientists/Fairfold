// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API. Defined once, here, so useLoad reads
// again only when the page asks it to. A paged list's key is its filters as
// JSON, which stay in memory.

import { call } from '@pixel-scientists/domain/api';

import {
  getCandidate,
  getRecruitmentFigures,
  getRecruitmentOverview,
  getRecruitmentSettings,
  getScoreBoard,
  getScoring,
  getVacancy,
  getVacancyChoices,
  listCandidates,
  listInterviews,
  listMyScoring,
  listReferences,
  listVacancies,
  readPersonRecruitment,
} from '../contracts/index.ts';
import type { CandidateQuery, FiguresQuery, Step, VacancyQuery } from '../contracts/index.ts';

export const loadOverview = () => call(getRecruitmentOverview, {});

export const loadSettings = () => call(getRecruitmentSettings, {});

/**
 * The settings a list or form chooses from. Before recruitment is set up they are
 * only suggestions, which nothing can be filed under, so there is nothing to
 * choose. The Settings page shows the suggestions themselves.
 */
export async function loadInUse() {
  const settings = await loadSettings();
  return settings.setUp ? settings : { ...settings, stages: [], lists: [] };
}

export const loadChoices = () => call(getVacancyChoices, {});

export const loadVacancy = (vacancyId: string) => call(getVacancy, { params: { vacancyId } });

/** A vacancy with what it could choose from, for its forms. */
export async function loadVacancyForm(vacancyId: string) {
  const [vacancy, choices] = await Promise.all([loadVacancy(vacancyId), loadChoices()]);
  return { vacancy, choices };
}

export const loadCandidate = (candidateId: string) =>
  call(getCandidate, { params: { candidateId } });

export const loadReferences = (candidateId: string) =>
  call(listReferences, { params: { candidateId } });

/** A candidate with the stages, reasons and checks their page's dialogs offer. */
export async function loadCandidatePage(candidateId: string) {
  const [candidate, settings] = await Promise.all([loadCandidate(candidateId), loadInUse()]);
  return { candidate, settings };
}

export const loadScoreBoard = (vacancyId: string, step: Step) =>
  call(getScoreBoard, { params: { vacancyId }, query: { step } });

export const loadMyScoring = () => call(listMyScoring, {});

/** `key` is the candidate's id and the step, with a space between. */
export function loadScoring(key: string) {
  const [candidateId = '', step] = key.split(' ');
  return call(getScoring, {
    params: { candidateId },
    query: { step: step === 'interview' ? 'interview' : 'sift' },
  });
}

/** One vacancy's interviews, or every one to come where `vacancy` is empty. */
export const loadInterviews = (vacancy: string) =>
  call(listInterviews, { query: vacancy === '' ? {} : { vacancy } });

/** The newest vacancies, for a drop-down. An older one's candidates are reached from its own page. */
export const loadVacancyOptions = () => call(listVacancies, { query: {} });

/** The settings and the vacancies a list or form of candidates chooses between. */
export async function loadCandidateFilters() {
  const [settings, vacancies] = await Promise.all([loadInUse(), loadVacancyOptions()]);
  return { settings, vacancies: vacancies.items };
}

const after = (cursor: string | undefined) => (cursor === undefined ? {} : { cursor });

export const pageOfVacancies = (key: string, cursor?: string) =>
  call(listVacancies, { query: { ...(JSON.parse(key) as VacancyQuery), ...after(cursor) } });

export const pageOfCandidates = (key: string, cursor?: string) =>
  call(listCandidates, { body: { ...(JSON.parse(key) as CandidateQuery), ...after(cursor) } });

export const loadFigures = (key: string) =>
  call(getRecruitmentFigures, { query: JSON.parse(key) as FiguresQuery });

export const loadPerson = (person: string) => call(readPersonRecruitment, { body: { person } });
