// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The impact module's published contracts (ADR 0016): outcomes frameworks
// with their indicators, targets, results with evidence, learning notes, a
// framework's progress, and audit action codes, safe for the browser.

import '@pixel-scientists/domain/jitless';

export { impactAuditActions, type ImpactAuditAction } from './audit.ts';
export { MAX_FIGURE, figureProblem, figureSchema } from './figures.ts';
export {
  figureLabel,
  figureText,
  formatFigure,
  parseFigure,
  type Figure,
  type Measure,
} from './figure-words.ts';
export {
  MAX_INDICATORS,
  MAX_OUTCOMES,
  MAX_UNIT_LABEL,
  frameworkDiff,
  frameworkInputSchema,
  frameworkListSchema,
  frameworkSchema,
  indicatorAggregations,
  indicatorDirections,
  indicatorUnits,
  labelledUnits,
  type Framework,
  type FrameworkChange,
  type FrameworkInput,
  type FrameworkList,
  type IndicatorAggregation,
  type IndicatorDirection,
  type IndicatorUnit,
} from './frameworks.ts';
export { impactMessages, impactRefusals, type ImpactMessage } from './messages.ts';
export {
  learningNoteInputSchema,
  learningNoteListSchema,
  learningNoteSchema,
  type LearningNote,
  type LearningNoteInput,
  type LearningNoteList,
} from './notes.ts';
export { programmeChoiceListSchema, type ProgrammeChoiceList } from './programmes.ts';
export {
  MAX_EVIDENCE,
  resultInputSchema,
  resultPageSchema,
  resultQuerySchema,
  resultSchema,
  resultSources,
  resultUpdateSchema,
  type Result,
  type ResultInput,
  type ResultPage,
  type ResultQuery,
  type ResultSource,
  type ResultUpdate,
} from './results.ts';
export {
  acceptFigure,
  addFigureEvidence,
  archiveFramework,
  changeFigure,
  createFramework,
  createLearningNote,
  createResult,
  createTarget,
  downloadFigureEvidence,
  downloadReportedEvidence,
  downloadResultEvidence,
  getApplicantFigures,
  getFramework,
  getFrameworkHistory,
  getFrameworkSummary,
  getFrameworkRollup,
  listIndicatorGrants,
  getResult,
  impactRoutes,
  listFrameworks,
  listLearningNotes,
  listProgrammeChoices,
  listReportedFigures,
  listResults,
  listTargets,
  queryFigure,
  removeFigureEvidence,
  removeLearningNote,
  removeResult,
  removeTarget,
  updateFramework,
  reportFigure,
  updateResult,
  updateTarget,
  uploadResultEvidence,
  withdrawFigure,
} from './routes.ts';
export {
  MAX_FIGURE_EVIDENCE,
  applicantFiguresSchema,
  figureQuestionSchema,
  reportableIndicatorSchema,
  reportedFigureInputSchema,
  reportedFigureListSchema,
  reportedFigureQuerySchema,
  reportedFigureSchema,
  reportedFigureUpdateSchema,
  reportedStates,
  type ApplicantFigures,
  type FigureQuestion,
  type ReportableIndicator,
  type ReportedFigure,
  type ReportedFigureInput,
  type ReportedFigureList,
  type ReportedFigureQuery,
  type ReportedFigureUpdate,
  type ReportedState,
} from './reported.ts';
export {
  frameworkRollupSchema,
  indicatorGrantsQuerySchema,
  indicatorGrantsSchema,
  indicatorRollupSchema,
  MAX_ROLLUP_GRANTS,
  periodRollupSchema,
  programmeRollupSchema,
  type FrameworkRollup,
  type IndicatorGrants,
  type IndicatorGrantsQuery,
  type IndicatorRollup,
} from './rollup.ts';
export {
  frameworkSummarySchema,
  indicatorSummarySchema,
  summaryQuerySchema,
  type FrameworkSummary,
  type IndicatorSummary,
  type SummaryQuery,
} from './summary.ts';
export {
  targetInputSchema,
  targetListSchema,
  targetSchema,
  targetUpdateSchema,
  type Target,
  type TargetInput,
  type TargetList,
  type TargetUpdate,
} from './targets.ts';
