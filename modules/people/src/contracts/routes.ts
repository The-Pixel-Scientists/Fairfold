// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people module's staff routes (ADR 0004): console only, over the whole
// tenant, each under one of the module's permissions. The acting member
// always comes from the session.
//
// - Members who view vacancies read the jobs and the figures, and nobody
//   who has applied.
// - Members who view candidates read who has applied and where they stand.
//   One who is also shortlisting a job blind is not told who its candidates
//   are until its shortlisting has finished, whatever else they may do.
// - Members who manage candidates add and move them, run interviews, make
//   offers and record checks. That permission is in the rule-9 set, because
//   a move can turn someone down.
// - Members who manage vacancies write them, say how candidates are chosen,
//   and open and close them. Approving one is a permission of its own with a
//   recent sign-in, and nobody approves what they asked for.
// - Members who score reach only the candidates of vacancies whose panel
//   they sit on, through the scoring routes alone.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes } from '@pixel-scientists/domain/files';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  candidateChangeSchema,
  candidateInputSchema,
  candidatePageSchema,
  candidateQuerySchema,
  candidateSchema,
  moveCandidatesSchema,
  movedSchema,
  offerCheckInputSchema,
  offerInputSchema,
  offerStatusInputSchema,
  personQuerySchema,
  personRecruitmentSchema,
  stepQuerySchema,
} from './candidates.ts';
import {
  bookSlotSchema,
  slotChangeSchema,
  slotListSchema,
  slotOutcomeSchema,
  slotQuerySchema,
  slotsInputSchema,
} from './interviews.ts';
import { figuresQuerySchema, figuresSchema, overviewSchema } from './overview.ts';
import {
  myScoringListSchema,
  scoreBoardSchema,
  scoringPageSchema,
  sheetInputSchema,
} from './scoring.ts';
import { settingsInputSchema, settingsSchema } from './settings.ts';
import {
  decideVacancySchema,
  finishSiftSchema,
  questionsInputSchema,
  selectionInputSchema,
  vacancyChoicesSchema,
  vacancyInputSchema,
  vacancyPageSchema,
  vacancyQuerySchema,
  vacancySchema,
  vacancyStatusInputSchema,
} from './vacancies.ts';

const base = { audience: 'console', module: 'people', scope: 'tenant' } as const;
const read = { ...base, permission: 'people.vacancies.read' } as const;
const write = { ...base, permission: 'people.vacancies.manage' } as const;
const approve = { ...base, permission: 'people.vacancies.approve', stepUp: true } as const;
const see = { ...base, permission: 'people.candidates.read' } as const;
const manage = { ...base, permission: 'people.candidates.manage' } as const;
const score = { ...base, permission: 'people.panel.score' } as const;
const configure = { ...base, permission: 'people.settings.manage' } as const;

const vacancy = { params: z.strictObject({ vacancyId: idSchema }) } as const;
const candidate = { params: z.strictObject({ candidateId: idSchema }) } as const;
const candidateFile = {
  params: z.strictObject({ candidateId: idSchema, fileId: idSchema }),
} as const;
const slot = { params: z.strictObject({ slotId: idSchema }) } as const;
const scoring = {
  params: z.strictObject({ candidateId: idSchema }),
  query: stepQuerySchema,
} as const;

export const getRecruitmentOverview = defineRoute({
  ...see,
  method: 'GET',
  path: '/console/recruitment/overview',
  summary: 'Read what needs doing across recruitment, and how it stands now',
  responses: { 200: overviewSchema },
});

export const getRecruitmentFigures = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/recruitment/figures',
  summary: 'Read twelve months of applications, time to fill, offers and sources',
  query: figuresQuerySchema,
  responses: { 200: figuresSchema },
});

export const getRecruitmentSettings = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/recruitment/settings',
  summary: 'Read how recruitment is set up, or what Fairfold suggests before it is',
  responses: { 200: settingsSchema },
});

export const setUpRecruitment = defineRoute({
  ...configure,
  method: 'POST',
  path: '/console/recruitment/settings',
  summary: 'Set recruitment up from the suggested rules, stages and lists',
  responses: { 200: settingsSchema },
});

export const saveRecruitmentSettings = defineRoute({
  ...configure,
  method: 'PUT',
  refusesStale: true,
  path: '/console/recruitment/settings',
  summary: 'Change how recruitment is set up',
  body: settingsInputSchema,
  responses: { 200: settingsSchema },
});

export const listVacancies = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/recruitment/vacancies',
  summary: 'List vacancies with how many have applied and where they stand',
  query: vacancyQuerySchema,
  responses: { 200: vacancyPageSchema },
});

export const getVacancyChoices = defineRoute({
  ...write,
  method: 'GET',
  path: '/console/recruitment/vacancy-choices',
  summary: 'List the forms, members, contracts and files a vacancy can use',
  responses: { 200: vacancyChoicesSchema },
});

export const createVacancy = defineRoute({
  ...write,
  method: 'POST',
  idempotent: true,
  path: '/console/recruitment/vacancies',
  summary: 'Write a vacancy, as a draft',
  body: vacancyInputSchema,
  responses: { 201: vacancySchema },
});

export const getVacancy = defineRoute({
  ...read,
  ...vacancy,
  method: 'GET',
  path: '/console/recruitment/vacancies/:vacancyId',
  summary: 'Read a vacancy',
  responses: { 200: vacancySchema },
});

export const updateVacancy = defineRoute({
  ...write,
  ...vacancy,
  method: 'PUT',
  refusesStale: true,
  path: '/console/recruitment/vacancies/:vacancyId',
  summary: 'Change a vacancy and its advert',
  body: vacancyInputSchema,
  responses: { 200: vacancySchema },
});

export const copyVacancy = defineRoute({
  ...write,
  ...vacancy,
  method: 'POST',
  idempotent: true,
  path: '/console/recruitment/vacancies/:vacancyId/copies',
  summary: 'Start a new vacancy from an earlier one, with how its candidates are chosen',
  responses: { 201: vacancySchema },
});

export const saveVacancySelection = defineRoute({
  ...write,
  ...vacancy,
  method: 'PUT',
  refusesStale: true,
  path: '/console/recruitment/vacancies/:vacancyId/selection',
  summary: 'Change who chooses candidates for a vacancy, on what, and what they are shown',
  body: selectionInputSchema,
  responses: { 200: vacancySchema },
});

export const saveVacancyQuestions = defineRoute({
  ...write,
  ...vacancy,
  method: 'PUT',
  refusesStale: true,
  path: '/console/recruitment/vacancies/:vacancyId/questions',
  summary: 'Change what every candidate is asked at interview',
  body: questionsInputSchema,
  responses: { 200: vacancySchema },
});

export const askVacancyApproval = defineRoute({
  ...write,
  ...vacancy,
  method: 'POST',
  path: '/console/recruitment/vacancies/:vacancyId/approval',
  summary: 'Ask for a vacancy to be approved',
  responses: { 200: vacancySchema },
});

export const takeBackVacancyApproval = defineRoute({
  ...write,
  ...vacancy,
  method: 'DELETE',
  path: '/console/recruitment/vacancies/:vacancyId/approval',
  summary: 'Take back a request for approval, to change the vacancy',
  responses: { 200: vacancySchema },
});

export const decideVacancy = defineRoute({
  ...approve,
  ...vacancy,
  method: 'POST',
  path: '/console/recruitment/vacancies/:vacancyId/decision',
  summary: 'Approve recruiting for a post, or do not',
  body: decideVacancySchema,
  responses: { 200: vacancySchema },
});

export const setVacancyStatus = defineRoute({
  ...write,
  ...vacancy,
  method: 'POST',
  path: '/console/recruitment/vacancies/:vacancyId/status',
  summary: 'Advertise a job on the portal, close it or cancel it',
  body: vacancyStatusInputSchema,
  responses: { 200: vacancySchema },
});

export const removeVacancy = defineRoute({
  ...write,
  ...vacancy,
  method: 'DELETE',
  path: '/console/recruitment/vacancies/:vacancyId',
  summary: 'Remove a vacancy nobody has applied for',
  responses: { 204: null },
});

export const getVacancyHistory = defineRoute({
  ...read,
  ...vacancy,
  method: 'GET',
  path: '/console/recruitment/vacancies/:vacancyId/history',
  summary: "Read a vacancy's own changes, newest first",
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const getScoreBoard = defineRoute({
  ...see,
  ...vacancy,
  query: stepQuerySchema,
  method: 'GET',
  path: '/console/recruitment/vacancies/:vacancyId/scores',
  summary: 'Read every candidate at a step, criterion by criterion',
  responses: { 200: scoreBoardSchema },
});

export const finishVacancySift = defineRoute({
  ...manage,
  ...vacancy,
  method: 'POST',
  path: '/console/recruitment/vacancies/:vacancyId/sift',
  summary: 'Finish shortlisting, which fixes the scores and shows the panel who candidates are',
  body: finishSiftSchema,
  responses: { 200: vacancySchema },
});

export const listCandidates = defineRoute({
  ...see,
  method: 'POST',
  path: '/console/recruitment/candidates/search',
  summary: 'List candidates, newest first, the search in the body',
  body: candidateQuerySchema,
  responses: { 200: candidatePageSchema },
});

export const addCandidate = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/recruitment/candidates',
  summary: 'Add someone who applied another way',
  body: candidateInputSchema,
  responses: { 201: candidateSchema },
});

export const moveCandidates = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/recruitment/candidates/moves',
  summary: 'Move candidates to a stage, with one reason for all of them',
  body: moveCandidatesSchema,
  responses: { 200: movedSchema },
});

export const getCandidate = defineRoute({
  ...see,
  ...candidate,
  method: 'GET',
  path: '/console/recruitment/candidates/:candidateId',
  summary: 'Read a candidate, recording the read',
  responses: { 200: candidateSchema },
});

export const updateCandidate = defineRoute({
  ...manage,
  ...candidate,
  method: 'PUT',
  refusesStale: true,
  path: '/console/recruitment/candidates/:candidateId',
  summary: 'Change the note on a candidate and where they heard of the job',
  body: candidateChangeSchema,
  responses: { 200: candidateSchema },
});

export const getCandidateHistory = defineRoute({
  ...see,
  ...candidate,
  method: 'GET',
  path: '/console/recruitment/candidates/:candidateId/history',
  summary: "Read a candidate's own changes, newest first",
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const downloadCandidateFile = defineRoute({
  ...see,
  ...candidateFile,
  method: 'GET',
  path: '/console/recruitment/candidates/:candidateId/files/:fileId',
  summary: 'Download a file a candidate sent, recording the read',
  responses: { 200: { raw: fileTypes } },
});

export const makeOffer = defineRoute({
  ...manage,
  ...candidate,
  method: 'POST',
  idempotent: true,
  path: '/console/recruitment/candidates/:candidateId/offers',
  summary: 'Offer a candidate the job',
  body: offerInputSchema,
  responses: { 201: candidateSchema },
});

export const settleOffer = defineRoute({
  ...manage,
  ...candidate,
  method: 'POST',
  path: '/console/recruitment/candidates/:candidateId/offer',
  summary: 'Record the answer a candidate gave to an offer, or withdraw it',
  body: offerStatusInputSchema,
  responses: { 200: candidateSchema },
});

export const recordOfferCheck = defineRoute({
  ...manage,
  params: z.strictObject({ candidateId: idSchema, itemId: idSchema }),
  method: 'PUT',
  refusesStale: true,
  path: '/console/recruitment/candidates/:candidateId/checks/:itemId',
  summary: 'Record that a check was seen before someone starts, and never what it says',
  body: offerCheckInputSchema,
  responses: { 200: candidateSchema },
});

export const returnSheet = defineRoute({
  ...manage,
  params: z.strictObject({ candidateId: idSchema, sheetId: idSchema }),
  method: 'POST',
  path: '/console/recruitment/candidates/:candidateId/sheets/:sheetId/return',
  summary: 'Return scores to the member who sent them, to change',
  responses: { 200: candidateSchema },
});

export const readPersonRecruitment = defineRoute({
  ...see,
  method: 'POST',
  path: '/console/recruitment/people/search',
  summary: "Read one person's applications, for their shared record",
  body: personQuerySchema,
  responses: { 200: personRecruitmentSchema },
});

export const listInterviews = defineRoute({
  ...see,
  method: 'GET',
  path: '/console/recruitment/interviews',
  summary: 'List interview times to come, or every one for a vacancy',
  query: slotQuerySchema,
  responses: { 200: slotListSchema },
});

export const addInterviews = defineRoute({
  ...manage,
  ...vacancy,
  method: 'POST',
  idempotent: true,
  path: '/console/recruitment/vacancies/:vacancyId/interviews',
  summary: 'Add a run of interview times',
  body: slotsInputSchema,
  responses: { 201: slotListSchema },
});

export const changeInterview = defineRoute({
  ...manage,
  ...slot,
  method: 'PUT',
  refusesStale: true,
  path: '/console/recruitment/interviews/:slotId',
  summary: 'Change an interview time nobody has',
  body: slotChangeSchema,
  responses: { 200: slotListSchema },
});

export const removeInterview = defineRoute({
  ...manage,
  ...slot,
  method: 'DELETE',
  path: '/console/recruitment/interviews/:slotId',
  summary: 'Remove an interview time nobody has',
  responses: { 200: slotListSchema },
});

export const bookInterview = defineRoute({
  ...manage,
  ...slot,
  method: 'POST',
  path: '/console/recruitment/interviews/:slotId/candidate',
  summary: 'Give a candidate an interview time, or take them off it',
  body: bookSlotSchema,
  responses: { 200: slotListSchema },
});

export const recordInterview = defineRoute({
  ...manage,
  ...slot,
  method: 'POST',
  refusesStale: true,
  path: '/console/recruitment/interviews/:slotId/outcome',
  summary: 'Record whether a candidate came to their interview',
  body: slotOutcomeSchema,
  responses: { 200: slotListSchema },
});

export const listMyScoring = defineRoute({
  ...score,
  method: 'GET',
  path: '/console/recruitment/scoring',
  summary: 'List the candidates the caller is asked to score',
  responses: { 200: myScoringListSchema },
});

export const getScoring = defineRoute({
  ...score,
  ...scoring,
  method: 'GET',
  path: '/console/recruitment/scoring/:candidateId',
  summary: 'Read a candidate to score, as the panel may see them, recording the read',
  responses: { 200: scoringPageSchema },
});

export const saveScoring = defineRoute({
  ...score,
  ...scoring,
  method: 'PUT',
  refusesStale: true,
  path: '/console/recruitment/scoring/:candidateId',
  summary: "Save the caller's scores for a candidate, or send them",
  body: sheetInputSchema,
  responses: { 200: scoringPageSchema },
});

export const downloadScoringFile = defineRoute({
  ...score,
  ...candidateFile,
  method: 'GET',
  path: '/console/recruitment/scoring-files/:candidateId/:fileId',
  summary: 'Download a file from a candidate the caller scores, when the panel may see it',
  responses: { 200: { raw: fileTypes } },
});

export const peopleRoutes = {
  getRecruitmentOverview,
  getRecruitmentFigures,
  getRecruitmentSettings,
  setUpRecruitment,
  saveRecruitmentSettings,
  listVacancies,
  getVacancyChoices,
  createVacancy,
  getVacancy,
  updateVacancy,
  copyVacancy,
  saveVacancySelection,
  saveVacancyQuestions,
  askVacancyApproval,
  takeBackVacancyApproval,
  decideVacancy,
  setVacancyStatus,
  removeVacancy,
  getVacancyHistory,
  getScoreBoard,
  finishVacancySift,
  listCandidates,
  addCandidate,
  moveCandidates,
  getCandidate,
  updateCandidate,
  getCandidateHistory,
  downloadCandidateFile,
  makeOffer,
  settleOffer,
  recordOfferCheck,
  returnSheet,
  readPersonRecruitment,
  listInterviews,
  addInterviews,
  changeInterview,
  removeInterview,
  bookInterview,
  recordInterview,
  listMyScoring,
  getScoring,
  saveScoring,
  downloadScoringFile,
} as const;
