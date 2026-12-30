// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The insight module's published contracts (ADR 0016): report definitions
// and runs, equality monitoring reports with their disclosure rule,
// publication runs, the data contract pages, and audit action codes, safe
// for the browser.

import '@pixel-scientists/domain/jitless';

export { insightAuditActions, type InsightAuditAction } from './audit.ts';
export {
  dataContractList,
  dataContractListSchema,
  type DataContractList,
} from './data-contracts.ts';
export {
  groupOf,
  reportDefinitionDiff,
  reportDefinitionInputSchema,
  reportDefinitionListSchema,
  reportDefinitionSchema,
  reportKinds,
  reportOperators,
  timeBuckets,
  timeColumnTypes,
  type ReportDefinition,
  type ReportDefinitionChange,
  type ReportDefinitionInput,
  type ReportDefinitionList,
  type ReportKind,
  type TimeBucket,
} from './definitions.ts';
export {
  appliedDisclosureRuleSchema,
  disclosureFloor,
  disclosureRuleInputSchema,
  disclosureRuleSchema,
  type AppliedDisclosureRule,
  type DisclosureRule,
  type DisclosureRuleInput,
} from './disclosure.ts';
export {
  insightMessages,
  insightRefusals,
  withheldMessage,
  type InsightMessage,
} from './messages.ts';
export {
  HIDDEN_FIGURE,
  monitoringBreakdowns,
  monitoringCellSchema,
  monitoringCodeSchema,
  monitoringColumnWords,
  monitoringDownloadSchema,
  monitoringFilterSchema,
  monitoringReportSchema,
  monitoringRoundsSchema,
  NO_STAGE,
  OTHER_OUTCOMES,
  type MonitoringBreakdown,
  type MonitoringCell,
  type MonitoringDownload,
  type MonitoringFilter,
  type MonitoringReport,
  type MonitoringRounds,
} from './monitoring.ts';
export {
  publicationKinds,
  publicationRunInputSchema,
  publicationRunListSchema,
  publicationRunSchema,
  publicationStates,
  type PublicationKind,
  type PublicationRun,
  type PublicationRunInput,
  type PublicationRunList,
  type PublicationState,
} from './publications.ts';
export {
  dashboardInputSchema,
  dashboardListSchema,
  dashboardSchema,
  dashboardSharing,
  dashboardTeamsSchema,
  MAX_DASHBOARD_TILES,
  type Dashboard,
  type DashboardInput,
  type DashboardList,
  type DashboardSharing,
  type DashboardTeams,
} from './dashboards.ts';
export {
  chartsFor,
  dashboardCharts,
  rateAgainst,
  targetDirections,
  targetRatings,
  targetSchema,
  type DashboardChart,
  type Target,
  type TargetDirection,
  type TargetRating,
} from './tiles.ts';
export {
  dateOfFilterDay,
  filterDayOf,
  filterDays,
  filterDayValue,
  isFilterDayValue,
  type FilterDay,
} from './filter-days.ts';
export {
  MAX_COLUMN_VALUES,
  readyMadeDashboardSchema,
  readyMadeListSchema,
  reportOfTile,
  type ColumnValues,
  type ReadyMade,
  type ReadyMadeDashboard,
  type ReadyMadeList,
  type ReadyMadeTile,
} from './ready-made.ts';
export { readyMadeDashboards } from './ready-made-list.ts';
export {
  LAST_MONTH_DAY,
  reportScheduleInputSchema,
  reportScheduleSchema,
  reportScheduleStateSchema,
  scheduleFrequencies,
  scheduleRecipients,
  type ReportSchedule,
  type ReportScheduleInput,
  type ReportScheduleState,
  type ScheduleFrequency,
  type ScheduleRecipients,
} from './schedules.ts';
export {
  archiveReportDefinition,
  copyReadyMadeDashboard,
  createDashboard,
  createReportDefinition,
  downloadMonitoringReport,
  downloadPublicationRun,
  getDashboard,
  getDisclosureRule,
  getMonitoringReportRun,
  getPublicationRun,
  getReportDefinition,
  getReportRun,
  getReportSchedule,
  insightRoutes,
  listColumnValues,
  listDashboards,
  listDashboardTeams,
  listDataContracts,
  listMonitoringRounds,
  listPublicationRuns,
  listReadyMadeDashboards,
  listReportDefinitions,
  markPublicationRunSubmitted,
  openReadyMadeDashboard,
  preparePublicationRun,
  removeDashboard,
  removeReportSchedule,
  runMonitoringReport,
  runReport,
  saveReportSchedule,
  updateDashboard,
  updateDisclosureRule,
  updateReportDefinition,
} from './routes.ts';
export { namedRecords, namesRecords } from './named-records.ts';
export { financialYear, periodIsOver, periodsBetween } from './periods.ts';
export {
  MAX_REPORT_ROWS,
  reportFiguresSchema,
  reportResultSchema,
  reportRunOutcomes,
  reportRunSchema,
  type ReportFigures,
  type ReportResult,
  type ReportRun,
  type ReportRunOutcome,
} from './runs.ts';
