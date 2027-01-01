// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the screens read and send. Defined once, here, so useLoad reads again
// only when a page asks it to. Nothing here names a member, a tenant or an
// actor: the server takes them from the session.

import { call } from '@pixel-scientists/domain/api';
import type { ModuleId } from '@pixel-scientists/domain/platform';
import type { WarehouseTableName } from '@pixel-scientists/domain/warehouse';
import type { OpenedAt } from '@pixel-scientists/ui/tool';

import {
  archiveReportDefinition,
  copyReadyMadeDashboard,
  createDashboard,
  createReportDefinition,
  downloadMonitoringReport,
  getDashboard,
  getReportSchedule,
  getDisclosureRule,
  getPublicationRun,
  getReportDefinition,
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
} from '../contracts/index.ts';
import type {
  DashboardInput,
  DisclosureRuleInput,
  PublicationRunInput,
  ReportDefinitionInput,
  ReportScheduleInput,
} from '../contracts/index.ts';

export const loadReports = () => call(listReportDefinitions, {});
export const loadReport = (reportId: string) => call(getReportDefinition, { params: { reportId } });
export const loadPublicationRuns = () => call(listPublicationRuns, {});
export const loadPublicationRun = (runId: string) => call(getPublicationRun, { params: { runId } });
export const loadDisclosureRule = () => call(getDisclosureRule, {});
export const loadDataContracts = () => call(listDataContracts, {});
export const loadMonitoringRounds = () => call(listMonitoringRounds, {});

export const createReport = (body: ReportDefinitionInput) => call(createReportDefinition, { body });
export const updateReport = (reportId: string, body: ReportDefinitionInput, options: OpenedAt) =>
  call(updateReportDefinition, { params: { reportId }, body }, options);
export const archiveReport = (reportId: string) =>
  call(archiveReportDefinition, { params: { reportId } });
export const runWarehouseReport = (reportId: string) => call(runReport, { params: { reportId } });
export const runEqualityReport = (reportId: string) =>
  call(runMonitoringReport, { params: { reportId } });

export const takeEqualityReport = (reportId: string) =>
  call(downloadMonitoringReport, { params: { reportId } });

export const prepareRun = (body: PublicationRunInput, idempotencyKey?: string) =>
  call(preparePublicationRun, { body }, idempotencyKey === undefined ? {} : { idempotencyKey });
export const markSubmitted = (runId: string) =>
  call(markPublicationRunSubmitted, { params: { runId } });
export const changeDisclosureRule = (body: DisclosureRuleInput, options: OpenedAt) =>
  call(updateDisclosureRule, { body }, options);

export const loadDashboards = () => call(listDashboards, {});
export const loadDashboardTeams = () => call(listDashboardTeams, {});
export const loadDashboard = (dashboardId: string) =>
  call(getDashboard, { params: { dashboardId } });
export const makeDashboard = (body: DashboardInput) => call(createDashboard, { body });
export const changeDashboard = (dashboardId: string, body: DashboardInput, options: OpenedAt) =>
  call(updateDashboard, { params: { dashboardId }, body }, options);
export const deleteDashboard = (dashboardId: string) =>
  call(removeDashboard, { params: { dashboardId } });
export const loadReportSchedule = (reportId: string) =>
  call(getReportSchedule, { params: { reportId } });
export const setReportSchedule = (reportId: string, body: ReportScheduleInput, options: OpenedAt) =>
  call(saveReportSchedule, { params: { reportId }, body }, options);
export const stopReportSchedule = (reportId: string) =>
  call(removeReportSchedule, { params: { reportId } });

export const loadReadyMadeList = () => call(listReadyMadeDashboards, {});
export const loadReadyMade = (tool: ModuleId) => call(openReadyMadeDashboard, { body: { tool } });
export const copyReadyMade = (tool: ModuleId, options: { readonly idempotencyKey: string }) =>
  call(copyReadyMadeDashboard, { body: { tool } }, options);
export const loadColumnValues = ({
  source,
  column,
}: {
  source: WarehouseTableName;
  column: string;
}) => call(listColumnValues, { query: { source, column } });
