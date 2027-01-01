// SPDX-License-Identifier: AGPL-3.0-or-later
//
// impact's routes (ADR 0004): console only, over the whole tenant, each
// under one of the impact permissions. The acting member always comes from
// the session.
//
// - Members who view outcomes read frameworks, targets, results, learning
//   notes and a framework's progress, and the programmes a target or a
//   result may be for.
// - Members who set up outcomes make, change and archive frameworks, and
//   set, change and remove targets. Each framework change records a config
//   version.
// - Members who record results add, correct and remove results with their
//   evidence, and add and remove learning notes. Evidence is uploaded first,
//   scanned and stored unlinked, and a result links it by id when it is
//   recorded or corrected. Members who view outcomes download it.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes, fileViewSchema, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  caseworkFigureInputSchema,
  caseworkFiguresQuerySchema,
  caseworkFiguresSchema,
} from './casework-figures.ts';
import {
  formFigureInputSchema,
  formFiguresQuerySchema,
  formFiguresSchema,
} from './form-figures.ts';
import { frameworkInputSchema, frameworkListSchema, frameworkSchema } from './frameworks.ts';
import {
  askableIndicatorListSchema,
  programmeChoiceListSchema,
  reportChoiceListSchema,
  reportChoiceQuerySchema,
} from './programmes.ts';
import { projectOutcomesQuerySchema, projectOutcomesSchema } from './project-outcomes.ts';
import { learningNoteInputSchema, learningNoteListSchema, learningNoteSchema } from './notes.ts';
import {
  resultExportQuerySchema,
  resultExportSchema,
  resultInputSchema,
  resultPageSchema,
  resultQuerySchema,
  resultSchema,
  resultUpdateSchema,
} from './results.ts';
import {
  applicantFiguresSchema,
  figureQuestionSchema,
  grantFiguresQuerySchema,
  grantFiguresSchema,
  reportedFigureInputSchema,
  reportedFigureListSchema,
  reportedFigureQuerySchema,
  reportedFigureSchema,
  reportedFigureUpdateSchema,
} from './reported.ts';
import {
  frameworkRollupSchema,
  indicatorGrantsQuerySchema,
  indicatorGrantsSchema,
} from './rollup.ts';
import { frameworkSummarySchema, summaryQuerySchema } from './summary.ts';
import {
  targetInputSchema,
  targetListSchema,
  targetSchema,
  targetUpdateSchema,
} from './targets.ts';

const base = { audience: 'console', module: 'impact', scope: 'tenant' } as const;
const read = { ...base, permission: 'impact.frameworks.read' } as const;
const manage = { ...base, permission: 'impact.frameworks.manage' } as const;
const record = { ...base, permission: 'impact.results.manage' } as const;

const framework = { params: z.strictObject({ frameworkId: idSchema }) } as const;
const target = { params: z.strictObject({ targetId: idSchema }) } as const;
const result = { params: z.strictObject({ resultId: idSchema }) } as const;
const note = { params: z.strictObject({ noteId: idSchema }) } as const;

/** A grantee reporting for its own grant (ADR 0004): the platform checks the permission, the handler the grant. */
const mine = {
  audience: 'portal',
  module: 'impact',
  permission: 'impact.figures.report',
  scope: 'own_application',
} as const;
const grant = { params: z.strictObject({ applicationId: idSchema }) } as const;
const ownFigure = {
  params: z.strictObject({ applicationId: idSchema, figureId: idSchema }),
} as const;
const ownEvidence = {
  params: z.strictObject({ applicationId: idSchema, figureId: idSchema, fileId: idSchema }),
} as const;
const figure = { params: z.strictObject({ figureId: idSchema }) } as const;
const figureFile = { params: z.strictObject({ figureId: idSchema, fileId: idSchema }) } as const;

export const listFrameworks = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/outcome-frameworks',
  outside: { carries: 'internal', tool: 'list_frameworks' },
  summary: 'List outcomes frameworks by name, archived frameworks last',
  responses: { 200: frameworkListSchema },
});

export const getFramework = defineRoute({
  ...read,
  ...framework,
  method: 'GET',
  path: '/console/outcome-frameworks/:frameworkId',
  outside: { carries: 'internal' },
  summary: 'Read a framework with its outcomes and indicators',
  responses: { 200: frameworkSchema },
});

/** Who made and changed a framework, and when (#193). */
export const getFrameworkHistory = defineRoute({
  ...read,
  ...framework,
  method: 'GET',
  path: '/console/outcome-frameworks/:frameworkId/history',
  summary: 'Read the changes to a framework, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const createFramework = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/outcome-frameworks',
  summary: 'Make an outcomes framework',
  body: frameworkInputSchema,
  responses: { 201: frameworkSchema },
});

export const updateFramework = defineRoute({
  ...manage,
  ...framework,
  method: 'PUT',
  refusesStale: true,
  path: '/console/outcome-frameworks/:frameworkId',
  summary: "Change a framework's name, description, outcomes or indicators",
  body: frameworkInputSchema,
  responses: { 200: frameworkSchema },
});

export const archiveFramework = defineRoute({
  ...manage,
  ...framework,
  method: 'POST',
  path: '/console/outcome-frameworks/:frameworkId/archive',
  summary: 'Archive a framework, which then takes no changes, targets or results',
  responses: { 200: frameworkSchema },
});

export const getFrameworkSummary = defineRoute({
  ...read,
  ...framework,
  method: 'GET',
  path: '/console/outcome-frameworks/:frameworkId/summary',
  outside: { carries: 'internal', tool: 'read_framework_summary' },
  summary: "Read each indicator's combined results beside its target and baseline",
  query: summaryQuerySchema,
  responses: { 200: frameworkSummarySchema },
});

export const getFrameworkRollup = defineRoute({
  ...read,
  ...framework,
  method: 'GET',
  path: '/console/outcome-frameworks/:frameworkId/roll-up',
  summary:
    "Read each indicator's combined results by programme and by period, with how many grants reported",
  query: summaryQuerySchema,
  responses: { 200: frameworkRollupSchema },
});

export const listIndicatorGrants = defineRoute({
  ...read,
  ...framework,
  method: 'GET',
  path: '/console/outcome-frameworks/:frameworkId/indicator-grants',
  summary: "List the grants behind one indicator's results, each with its combined figure",
  query: indicatorGrantsQuerySchema,
  responses: { 200: indicatorGrantsSchema },
});

export const listProgrammeChoices = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/outcome-programmes',
  summary: 'List the programmes a target or a result may be for, by title',
  responses: { 200: programmeChoiceListSchema },
});

export const listReportChoices = defineRoute({
  ...record,
  method: 'GET',
  path: '/console/outcome-reports',
  summary: 'List the progress reports a grant has sent, for saying which one a figure came from',
  query: reportChoiceQuerySchema,
  responses: { 200: reportChoiceListSchema },
});

export const listAskableIndicators = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/outcome-indicators',
  summary: 'List the indicators a progress report form can ask for, by framework',
  responses: { 200: askableIndicatorListSchema },
});

export const listTargets = defineRoute({
  ...read,
  ...framework,
  method: 'GET',
  path: '/console/outcome-frameworks/:frameworkId/targets',
  summary: "List a framework's targets by indicator and period",
  responses: { 200: targetListSchema },
});

export const createTarget = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/indicator-targets',
  summary: 'Set a target for an indicator over a period, for a programme or overall',
  body: targetInputSchema,
  responses: { 201: targetSchema },
});

export const updateTarget = defineRoute({
  ...manage,
  ...target,
  method: 'PUT',
  refusesStale: true,
  path: '/console/indicator-targets/:targetId',
  summary: "Change a target's figure or baseline",
  body: targetUpdateSchema,
  responses: { 200: targetSchema },
});

export const removeTarget = defineRoute({
  ...manage,
  ...target,
  method: 'DELETE',
  path: '/console/indicator-targets/:targetId',
  summary: 'Remove a target',
  responses: { 204: null },
});

export const listResults = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/indicator-results',
  outside: { carries: 'personal', tool: 'list_indicator_results' },
  summary: "List a framework's results, latest period first, a page at a time",
  query: resultQuerySchema,
  responses: { 200: resultPageSchema },
});

export const exportResults = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/indicator-results-export',
  summary: "Export a framework's results, or one indicator's or programme's, as CSV",
  query: resultExportQuerySchema,
  responses: { 200: resultExportSchema },
});

export const getResult = defineRoute({
  ...read,
  ...result,
  method: 'GET',
  path: '/console/indicator-results/:resultId',
  outside: { carries: 'personal' },
  summary: 'Read a result with its note and evidence',
  responses: { 200: resultSchema },
});

export const createResult = defineRoute({
  ...record,
  method: 'POST',
  idempotent: true,
  path: '/console/indicator-results',
  outside: { carries: 'personal' },
  summary: 'Record a result for an indicator over a period',
  body: resultInputSchema,
  responses: { 201: resultSchema },
});

export const updateResult = defineRoute({
  ...record,
  ...result,
  method: 'PUT',
  refusesStale: true,
  path: '/console/indicator-results/:resultId',
  outside: { carries: 'personal' },
  summary: "Correct a result's figure, note or evidence",
  body: resultUpdateSchema,
  responses: { 200: resultSchema },
});

export const removeResult = defineRoute({
  ...record,
  ...result,
  method: 'DELETE',
  path: '/console/indicator-results/:resultId',
  summary: 'Remove a result recorded by mistake',
  responses: { 204: null },
});

export const uploadResultEvidence = defineRoute({
  ...record,
  method: 'POST',
  idempotent: true,
  path: '/console/indicator-evidence-files',
  summary: "Upload a file to add to a result's evidence, scanned before it is stored",
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: fileViewSchema },
});

export const downloadResultEvidence = defineRoute({
  ...read,
  params: z.strictObject({ resultId: idSchema, fileId: idSchema }),
  method: 'GET',
  path: '/console/indicator-results/:resultId/evidence/:fileId',
  summary: 'Download an evidence file from a result, recording the read',
  responses: { 200: { raw: fileTypes } },
});

export const listLearningNotes = defineRoute({
  ...read,
  ...framework,
  method: 'GET',
  path: '/console/outcome-frameworks/:frameworkId/learning-notes',
  summary: "List a framework's learning notes, newest first",
  responses: { 200: learningNoteListSchema },
});

export const createLearningNote = defineRoute({
  ...record,
  method: 'POST',
  idempotent: true,
  path: '/console/learning-notes',
  outside: { carries: 'personal' },
  summary: 'Add a learning note to a framework or one of its outcomes',
  body: learningNoteInputSchema,
  responses: { 201: learningNoteSchema },
});

export const removeLearningNote = defineRoute({
  ...record,
  ...note,
  method: 'DELETE',
  path: '/console/learning-notes/:noteId',
  summary: 'Remove a learning note',
  responses: { 204: null },
});

export const getApplicantFigures = defineRoute({
  ...mine,
  ...grant,
  method: 'GET',
  path: '/portal/applications/:applicationId/figures',
  summary: 'Read the indicators a grantee reports against and the figures it has reported',
  responses: { 200: applicantFiguresSchema },
});

export const reportFigure = defineRoute({
  ...mine,
  ...grant,
  method: 'POST',
  idempotent: true,
  path: '/portal/applications/:applicationId/figures',
  summary: "Report a figure for one of the grant's indicators over a period",
  body: reportedFigureInputSchema,
  responses: { 201: reportedFigureSchema },
});

export const changeFigure = defineRoute({
  ...mine,
  ...ownFigure,
  method: 'PUT',
  refusesStale: true,
  path: '/portal/applications/:applicationId/figures/:figureId',
  summary: 'Change a figure that is not yet accepted, and send it again',
  body: reportedFigureUpdateSchema,
  responses: { 200: reportedFigureSchema },
});

export const withdrawFigure = defineRoute({
  ...mine,
  ...ownFigure,
  method: 'DELETE',
  path: '/portal/applications/:applicationId/figures/:figureId',
  summary: 'Withdraw a figure that is not yet accepted, with its evidence',
  responses: { 204: null },
});

export const addFigureEvidence = defineRoute({
  ...mine,
  ...ownFigure,
  method: 'POST',
  idempotent: true,
  path: '/portal/applications/:applicationId/figures/:figureId/evidence',
  summary: 'Add an evidence file to a figure that is not yet accepted, scanned before it is stored',
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: fileViewSchema },
});

export const removeFigureEvidence = defineRoute({
  ...mine,
  ...ownEvidence,
  method: 'DELETE',
  path: '/portal/applications/:applicationId/figures/:figureId/evidence/:fileId',
  summary: 'Remove an evidence file from a figure that is not yet accepted',
  responses: { 204: null },
});

export const downloadFigureEvidence = defineRoute({
  ...mine,
  ...ownEvidence,
  method: 'GET',
  path: '/portal/applications/:applicationId/figures/:figureId/evidence/:fileId',
  summary: "Download an evidence file from one of the grant's figures",
  responses: { 200: { raw: fileTypes } },
});

export const listReportedFigures = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/reported-figures',
  outside: { carries: 'personal', tool: 'list_reported_figures' },
  summary: "List the figures grantees reported against a framework's indicators, latest first",
  query: reportedFigureQuerySchema,
  responses: { 200: reportedFigureListSchema },
});

export const listGrantFigures = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/grant-figures',
  outside: { carries: 'personal', tool: 'list_grant_figures' },
  summary: "List the figures one grant's grantee reported, across every framework, latest first",
  query: grantFiguresQuerySchema,
  responses: { 200: grantFiguresSchema },
});

export const getProjectOutcomes = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/project-outcomes',
  outside: { carries: 'internal', tool: 'get_project_outcomes' },
  summary: "Read what one of the charity's own projects achieved against its frameworks",
  query: projectOutcomesQuerySchema,
  responses: { 200: projectOutcomesSchema },
});

export const getFormFigures = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/form-figures',
  summary: "Add up a form's answers for the indicators its questions ask for",
  query: formFiguresQuerySchema,
  responses: { 200: formFiguresSchema },
});

export const recordFormFigure = defineRoute({
  ...record,
  method: 'POST',
  idempotent: true,
  path: '/console/form-figures',
  summary: "Record what a form's answers come to over a period as a result",
  body: formFigureInputSchema,
  responses: { 201: resultSchema },
});

export const getCaseworkFigures = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/casework-figures',
  summary: "Count a casework service's cases for the framework it works towards",
  query: caseworkFiguresQuerySchema,
  responses: { 200: caseworkFiguresSchema },
});

export const recordCaseworkFigure = defineRoute({
  ...record,
  method: 'POST',
  idempotent: true,
  path: '/console/casework-figures',
  summary: "Record what a casework service's cases come to over some months as a result",
  body: caseworkFigureInputSchema,
  responses: { 201: resultSchema },
});

export const acceptFigure = defineRoute({
  ...record,
  ...figure,
  method: 'POST',
  path: '/console/reported-figures/:figureId/accept',
  summary: "Accept a grantee's figure, recording it as a result from the grantee's report",
  responses: { 200: reportedFigureSchema },
});

export const queryFigure = defineRoute({
  ...record,
  ...figure,
  method: 'POST',
  path: '/console/reported-figures/:figureId/query',
  summary: "Send a grantee's figure back with a question",
  body: figureQuestionSchema,
  responses: { 200: reportedFigureSchema },
});

export const downloadReportedEvidence = defineRoute({
  ...read,
  ...figureFile,
  method: 'GET',
  path: '/console/reported-figures/:figureId/evidence/:fileId',
  summary: "Download an evidence file from a grantee's figure",
  responses: { 200: { raw: fileTypes } },
});

export const impactRoutes = {
  listFrameworks,
  getFramework,
  getFrameworkHistory,
  createFramework,
  updateFramework,
  archiveFramework,
  getFrameworkSummary,
  getFrameworkRollup,
  listIndicatorGrants,
  listProgrammeChoices,
  listReportChoices,
  listAskableIndicators,
  listTargets,
  createTarget,
  updateTarget,
  removeTarget,
  listResults,
  exportResults,
  getResult,
  createResult,
  updateResult,
  removeResult,
  uploadResultEvidence,
  downloadResultEvidence,
  listLearningNotes,
  createLearningNote,
  removeLearningNote,
  getApplicantFigures,
  reportFigure,
  changeFigure,
  withdrawFigure,
  addFigureEvidence,
  removeFigureEvidence,
  downloadFigureEvidence,
  listReportedFigures,
  listGrantFigures,
  getProjectOutcomes,
  getFormFigures,
  recordFormFigure,
  getCaseworkFigures,
  recordCaseworkFigure,
  acceptFigure,
  queryFigure,
  downloadReportedEvidence,
} as const;
