// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Case Management's routes (ADR 0081). None is marked `outside`, so no API
// client and no agent tool reaches one.
//
// Every route on a case names `cases.case` as its record and uses the
// `reachable` rule: the policy lets it through only for a case that is not
// restricted, or that the member or one of their teams is on. Lists carry no
// case in their address and filter by the same rule. Emergency access counts
// on the reads of one case and on nothing else.
//
// Routes on the organisation's own settings, and on what a form offers,
// reach no case and use `tenant`.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes, fileViewSchema, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  actionInputSchema,
  appointmentInputSchema,
  assessmentSaveInputSchema,
  assessmentSchema,
  assessmentStartInputSchema,
  caseCloseInputSchema,
  caseCopySchema,
  caseDetailsInputSchema,
  caseInputSchema,
  caseMoveInputSchema,
  caseOptionsSchema,
  casePageSchema,
  caseQuerySchema,
  caseSchema,
  caseTransferInputSchema,
  clientChoicesSchema,
  clientInputSchema,
  copyDecisionInputSchema,
  documentInputSchema,
  eraseInputSchema,
  flagEndInputSchema,
  flagInputSchema,
  goalInputSchema,
  lookUpInputSchema,
  lookUpSchema,
  noteInputSchema,
  notePageSchema,
  noteSchema,
  onCaseInputSchema,
  restrictionInputSchema,
  waitingResponsesSchema,
} from './cases.ts';
import { caseFiguresQuerySchema, caseFiguresSchema, caseOverviewSchema } from './overview.ts';
import { cursorSchema } from './schemas.ts';
import {
  assessmentDesignSchema,
  assessmentDraftInputSchema,
  assessmentFormInputSchema,
  assessmentFormListSchema,
  assessmentFormSchema,
  caseSettingsInputSchema,
  caseSettingsSchema,
  serviceInputSchema,
  serviceListSchema,
  serviceSchema,
  setUpChoicesSchema,
} from './settings.ts';

const staff = { audience: 'console', module: 'cases' } as const;
const onCase = { ...staff, scope: 'reachable', record: 'cases.case' } as const;
const read = { ...onCase, permission: 'cases.cases.read' } as const;
const write = { ...onCase, permission: 'cases.cases.write' } as const;
const allocate = { ...onCase, permission: 'cases.cases.allocate' } as const;
const restrict = { ...onCase, permission: 'cases.records.restrict' } as const;
const offer = { ...staff, permission: 'cases.cases.read', scope: 'tenant' } as const;
const takeIn = { ...staff, permission: 'cases.cases.write', scope: 'tenant' } as const;
const figures = { ...staff, permission: 'cases.figures.read', scope: 'tenant' } as const;
const manage = { ...staff, permission: 'cases.settings.manage', scope: 'tenant' } as const;

const one = { params: z.strictObject({ caseId: idSchema }) } as const;
const part = <const N extends string>(name: N) =>
  ({
    params: z.strictObject({ caseId: idSchema, [name]: idSchema } as {
      caseId: typeof idSchema;
    } & Record<N, typeof idSchema>),
  }) as const;

// ----------------------------------------------------------------- reading

export const getCaseOverview = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/case-overview',
  summary: 'What needs doing on the cases the member can open',
  responses: { 200: caseOverviewSchema },
});

export const listCases = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/cases',
  summary: 'List the cases the member can open, a page at a time',
  query: caseQuerySchema,
  responses: { 200: casePageSchema },
});

export const listCaseClients = defineRoute({
  ...write,
  method: 'GET',
  path: '/console/case-clients',
  summary: 'Find someone with a case the member can open, to add another case for them',
  query: z.strictObject({ q: z.string().trim().min(2).max(100) }),
  responses: { 200: clientChoicesSchema },
});

export const lookUpCases = defineRoute({
  ...staff,
  permission: 'cases.records.restrict',
  scope: 'tenant',
  method: 'POST',
  stepUp: true,
  path: '/console/case-look-ups',
  summary: 'Find whether a restricted case exists, before opening it in an emergency',
  body: lookUpInputSchema,
  responses: { 200: lookUpSchema },
});

export const getCase = defineRoute({
  ...read,
  ...one,
  method: 'GET',
  path: '/console/cases/:caseId',
  summary: 'Read a case, recording the read',
  responses: { 200: caseSchema },
});

export const listCaseNotes = defineRoute({
  ...read,
  ...one,
  method: 'GET',
  path: '/console/cases/:caseId/notes',
  summary: "Read a case's notes, newest first, a page at a time, recording the read",
  query: z.strictObject({ cursor: cursorSchema.optional() }),
  responses: { 200: notePageSchema },
});

export const getCaseHistory = defineRoute({
  ...read,
  ...one,
  method: 'GET',
  path: '/console/cases/:caseId/history',
  summary: 'Read who read and changed a case, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const getCaseAssessment = defineRoute({
  ...read,
  ...part('assessmentId'),
  method: 'GET',
  path: '/console/cases/:caseId/assessments/:assessmentId',
  summary: 'Read one assessment with its questions and answers, recording the read',
  responses: { 200: assessmentSchema },
});

export const downloadCaseDocument = defineRoute({
  ...read,
  ...part('documentId'),
  method: 'GET',
  path: '/console/cases/:caseId/documents/:documentId/file',
  summary: "Download one of a case's documents, recording the read",
  responses: { 200: { raw: fileTypes } },
});

export const getCaseCopy = defineRoute({
  ...allocate,
  ...one,
  method: 'GET',
  path: '/console/cases/:caseId/copy',
  summary: 'Everything held on a case, to read before giving the person a copy, recording the read',
  responses: { 200: caseCopySchema },
});

// ---------------------------------------------------------------- the case

export const createCase = defineRoute({
  ...write,
  method: 'POST',
  idempotent: true,
  path: '/console/cases',
  summary: 'Take in a referral, for someone new or someone already helped',
  body: caseInputSchema,
  responses: { 201: caseSchema },
});

export const updateCase = defineRoute({
  ...write,
  ...one,
  method: 'PUT',
  refusesStale: true,
  path: '/console/cases/:caseId/details',
  summary: "Change a case's referral, priority or review date",
  body: caseDetailsInputSchema,
  responses: { 200: caseSchema },
});

export const updateCaseClient = defineRoute({
  ...write,
  ...one,
  method: 'PUT',
  refusesStale: true,
  path: '/console/cases/:caseId/client',
  summary: 'Change the details of the person a case is about',
  body: clientInputSchema,
  responses: { 200: caseSchema },
});

export const moveCase = defineRoute({
  ...allocate,
  ...one,
  method: 'POST',
  path: '/console/cases/:caseId/move',
  summary: 'Decide a referral, put it on the waiting list, open it or reopen it',
  body: caseMoveInputSchema,
  responses: { 200: caseSchema },
});

export const closeCase = defineRoute({
  ...write,
  ...one,
  method: 'POST',
  path: '/console/cases/:caseId/close',
  summary: 'Close a case with why, a summary and what was reached',
  body: caseCloseInputSchema,
  responses: { 200: caseSchema },
});

export const transferCase = defineRoute({
  ...allocate,
  ...one,
  method: 'POST',
  path: '/console/cases/:caseId/service',
  summary: 'Move a case to another service, whose intake team is put on it',
  body: caseTransferInputSchema,
  responses: { 200: caseSchema },
});

export const addToCase = defineRoute({
  ...allocate,
  ...one,
  method: 'POST',
  path: '/console/cases/:caseId/people',
  summary: 'Put a member or a team on a case, or change whether it is in their caseload',
  body: onCaseInputSchema,
  responses: { 200: caseSchema },
});

export const removeFromCase = defineRoute({
  ...allocate,
  ...part('accessId'),
  method: 'DELETE',
  path: '/console/cases/:caseId/people/:accessId',
  summary: 'Take a member or a team off a case',
  responses: { 204: null },
});

export const restrictCase = defineRoute({
  ...restrict,
  ...one,
  method: 'POST',
  stepUp: true,
  path: '/console/cases/:caseId/restriction',
  summary: 'Keep a case to the people on it, or lift that',
  body: restrictionInputSchema,
  responses: { 200: caseSchema },
});

export const eraseCaseClient = defineRoute({
  ...allocate,
  ...one,
  method: 'POST',
  stepUp: true,
  path: '/console/cases/:caseId/erase',
  summary: 'Erase the person a case is about, from every case of theirs',
  body: eraseInputSchema,
  responses: { 200: caseSchema },
});

export const decideCaseCopy = defineRoute({
  ...allocate,
  ...part('requestId'),
  method: 'POST',
  path: '/console/cases/:caseId/copy-requests/:requestId',
  summary: 'Record that a copy the person asked for was given, or withheld and why',
  body: copyDecisionInputSchema,
  responses: { 200: caseSchema },
});

// ------------------------------------------------------------ work on it

export const addCaseNote = defineRoute({
  ...write,
  ...one,
  method: 'POST',
  idempotent: true,
  path: '/console/cases/:caseId/notes',
  summary: 'Write a note of a contact, or a correction to an earlier one',
  body: noteInputSchema,
  responses: { 201: noteSchema },
});

export const addCaseGoal = defineRoute({
  ...write,
  ...one,
  method: 'POST',
  path: '/console/cases/:caseId/goals',
  summary: 'Add a goal to the plan',
  body: goalInputSchema,
  responses: { 200: caseSchema },
});

export const updateCaseGoal = defineRoute({
  ...write,
  ...part('goalId'),
  method: 'PUT',
  path: '/console/cases/:caseId/goals/:goalId',
  summary: 'Change a goal, or say how it ended',
  refusesStale: true,
  body: goalInputSchema,
  responses: { 200: caseSchema },
});

export const addCaseAction = defineRoute({
  ...write,
  ...part('goalId'),
  method: 'POST',
  path: '/console/cases/:caseId/goals/:goalId/actions',
  summary: 'Add an action to a goal',
  body: actionInputSchema,
  responses: { 200: caseSchema },
});

export const updateCaseAction = defineRoute({
  ...write,
  ...part('actionId'),
  method: 'PUT',
  path: '/console/cases/:caseId/actions/:actionId',
  summary: 'Change an action, or mark it done',
  refusesStale: true,
  body: actionInputSchema,
  responses: { 200: caseSchema },
});

export const addCaseAppointment = defineRoute({
  ...write,
  ...one,
  method: 'POST',
  path: '/console/cases/:caseId/appointments',
  summary: 'Book an appointment',
  body: appointmentInputSchema,
  responses: { 200: caseSchema },
});

export const updateCaseAppointment = defineRoute({
  ...write,
  ...part('appointmentId'),
  method: 'PUT',
  path: '/console/cases/:caseId/appointments/:appointmentId',
  summary: 'Change an appointment, or say whether they came',
  refusesStale: true,
  body: appointmentInputSchema,
  responses: { 200: caseSchema },
});

export const addCaseFlag = defineRoute({
  ...write,
  ...one,
  method: 'POST',
  path: '/console/cases/:caseId/flags',
  summary: 'Raise a risk or a safeguarding concern',
  body: flagInputSchema,
  responses: { 200: caseSchema },
});

export const updateCaseFlag = defineRoute({
  ...write,
  ...part('flagId'),
  method: 'PUT',
  path: '/console/cases/:caseId/flags/:flagId',
  summary: 'Change a concern that is still open',
  refusesStale: true,
  body: flagInputSchema,
  responses: { 200: caseSchema },
});

export const endCaseFlag = defineRoute({
  ...write,
  ...part('flagId'),
  method: 'POST',
  path: '/console/cases/:caseId/flags/:flagId/end',
  summary: 'End a concern and say why',
  body: flagEndInputSchema,
  responses: { 200: caseSchema },
});

export const startCaseAssessment = defineRoute({
  ...write,
  ...one,
  method: 'POST',
  idempotent: true,
  path: '/console/cases/:caseId/assessments',
  summary: 'Start an assessment with the published version of its questions',
  body: assessmentStartInputSchema,
  responses: { 201: assessmentSchema },
});

export const saveCaseAssessment = defineRoute({
  ...write,
  ...part('assessmentId'),
  method: 'PUT',
  path: '/console/cases/:caseId/assessments/:assessmentId',
  summary: 'Save the answers to an assessment, or finish it',
  refusesStale: true,
  body: assessmentSaveInputSchema,
  responses: { 200: assessmentSchema },
});

export const uploadCaseFile = defineRoute({
  ...write,
  ...one,
  method: 'POST',
  idempotent: true,
  path: '/console/cases/:caseId/files',
  summary: 'Upload a file for a case, scanned before it is stored',
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: fileViewSchema },
});

export const addCaseDocument = defineRoute({
  ...write,
  ...one,
  method: 'POST',
  path: '/console/cases/:caseId/documents',
  summary: 'Add an uploaded file to a case',
  body: documentInputSchema,
  responses: { 200: caseSchema },
});

export const removeCaseDocument = defineRoute({
  ...write,
  ...part('documentId'),
  method: 'DELETE',
  path: '/console/cases/:caseId/documents/:documentId',
  summary: 'Take a document off a case, which deletes the file',
  responses: { 204: null },
});

// --------------------------------------------------- what the forms offer

export const getCaseOptions = defineRoute({
  ...offer,
  method: 'GET',
  path: '/console/case-options',
  summary: 'The services, people, teams and assessments a case can use',
  responses: { 200: caseOptionsSchema },
});

export const getCaseLists = defineRoute({
  ...offer,
  method: 'GET',
  path: '/console/case-lists',
  summary: "The organisation's own lists, to name what a case holds as codes",
  responses: { 200: caseSettingsSchema },
});

export const listWaitingResponses = defineRoute({
  ...takeIn,
  method: 'GET',
  path: '/console/case-referrals',
  summary: 'List the form responses waiting to be taken in as referrals',
  responses: { 200: waitingResponsesSchema },
});

// ----------------------------------------------------- figures and set-up

export const getCaseFigures = defineRoute({
  ...figures,
  method: 'GET',
  path: '/console/case-figures',
  summary: 'Referrals, waits, caseloads and results by month, as numbers alone',
  query: caseFiguresQuerySchema,
  responses: { 200: caseFiguresSchema },
});

export const listFigureLists = defineRoute({
  ...figures,
  method: 'GET',
  path: '/console/case-figure-lists',
  summary: "The organisation's own lists, to name what the figures count",
  responses: { 200: caseSettingsSchema },
});

export const getCaseSettings = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/case-settings',
  summary: "Read the organisation's lists for cases",
  responses: { 200: caseSettingsSchema },
});

export const setCaseSettings = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/case-settings',
  summary: "Change the organisation's lists for cases",
  body: caseSettingsInputSchema,
  responses: { 200: caseSettingsSchema },
});

export const listCaseServices = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/case-services',
  summary: 'List the services cases belong to',
  responses: { 200: serviceListSchema },
});

export const getCaseSetUpChoices = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/case-set-up-choices',
  summary: 'The teams, outcomes frameworks and forms a service can use',
  responses: { 200: setUpChoicesSchema },
});

const service = { params: z.strictObject({ serviceId: idSchema }) } as const;

export const createCaseService = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/case-services',
  summary: 'Add a service',
  body: serviceInputSchema,
  responses: { 201: serviceSchema },
});

export const updateCaseService = defineRoute({
  ...manage,
  ...service,
  method: 'PUT',
  refusesStale: true,
  path: '/console/case-services/:serviceId',
  summary: 'Change a service, or put it away',
  body: serviceInputSchema,
  responses: { 200: serviceSchema },
});

const form = { params: z.strictObject({ formId: idSchema }) } as const;

export const listAssessmentForms = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/case-assessment-forms',
  summary: 'List the assessments the organisation has designed',
  responses: { 200: assessmentFormListSchema },
});

export const getAssessmentForm = defineRoute({
  ...manage,
  ...form,
  method: 'GET',
  path: '/console/case-assessment-forms/:formId',
  summary: "Read an assessment's questions, the draft where there is one",
  responses: { 200: assessmentDesignSchema },
});

export const createAssessmentForm = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/case-assessment-forms',
  summary: 'Add an assessment, with a first draft of its questions',
  body: assessmentFormInputSchema,
  responses: { 201: assessmentDesignSchema },
});

export const updateAssessmentForm = defineRoute({
  ...manage,
  ...form,
  method: 'PUT',
  refusesStale: true,
  path: '/console/case-assessment-forms/:formId',
  summary: "Change an assessment's name or purpose, or put it away",
  body: assessmentFormInputSchema,
  responses: { 200: assessmentFormSchema },
});

export const saveAssessmentDraft = defineRoute({
  ...manage,
  ...form,
  method: 'PUT',
  refusesStale: true,
  path: '/console/case-assessment-forms/:formId/draft',
  summary: "Save a draft of an assessment's questions",
  body: assessmentDraftInputSchema,
  responses: { 200: assessmentDesignSchema },
});

export const publishAssessmentForm = defineRoute({
  ...manage,
  ...form,
  method: 'POST',
  path: '/console/case-assessment-forms/:formId/publish',
  summary: 'Publish the draft, which new assessments then use',
  responses: { 200: assessmentDesignSchema },
});

export const caseRoutes = {
  getCaseOverview,
  listCases,
  listCaseClients,
  lookUpCases,
  getCase,
  listCaseNotes,
  getCaseHistory,
  getCaseAssessment,
  downloadCaseDocument,
  getCaseCopy,
  createCase,
  updateCase,
  updateCaseClient,
  moveCase,
  closeCase,
  transferCase,
  addToCase,
  removeFromCase,
  restrictCase,
  eraseCaseClient,
  decideCaseCopy,
  addCaseNote,
  addCaseGoal,
  updateCaseGoal,
  addCaseAction,
  updateCaseAction,
  addCaseAppointment,
  updateCaseAppointment,
  addCaseFlag,
  updateCaseFlag,
  endCaseFlag,
  startCaseAssessment,
  saveCaseAssessment,
  uploadCaseFile,
  addCaseDocument,
  removeCaseDocument,
  getCaseOptions,
  getCaseLists,
  listWaitingResponses,
  getCaseFigures,
  listFigureLists,
  getCaseSettings,
  setCaseSettings,
  listCaseServices,
  getCaseSetUpChoices,
  createCaseService,
  updateCaseService,
  listAssessmentForms,
  getAssessmentForm,
  createAssessmentForm,
  updateAssessmentForm,
  saveAssessmentDraft,
  publishAssessmentForm,
} as const;
