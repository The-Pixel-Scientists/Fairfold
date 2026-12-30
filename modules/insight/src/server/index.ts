// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The insight module's server entry point (ADR 0016). `insightHandlers` is
// for apps/api/src/modules/insight.ts alone, which registers the routes and
// passes in grants' `monitoringCounts` and the warehouse's rows. Equality
// monitoring runs go through the run log (ADR 0032, rule 7). `regulatoryHandlers` serves the
// publication run routes and `preparePublication` the worker's preparation job.

import { dataContractList } from '../contracts/index.ts';
import type { InsightDependencies } from './context.ts';
import { dashboardHandlers } from './dashboards.ts';
import { definitionHandlers } from './definitions.ts';
import { disclosureHandlers } from './disclosure.ts';
import { monitoringHandlers } from './monitoring.ts';
import { readyMadeHandlers } from './ready-made.ts';
import { reportHandlers } from './reports.ts';
import { scheduleHandlers } from './schedules.ts';

export type {
  InsightContext,
  InsightDependencies,
  Reader,
  MonitoringCounts,
  MonitoringRoundList,
  WarehouseRead,
  WarehouseRow,
} from './context.ts';
export {
  reportEmail,
  scanReportSchedules,
  sendReportEmail,
  type ReportEmailDependencies,
  type ReportEmailOutcome,
  type ScheduleParams,
} from './schedules.ts';
export { nextSendAt } from './schedule-time.ts';
export {
  preparePublication,
  PUBLICATION_PREPARE_QUEUE,
  regulatoryHandlers,
  type PreparationDependencies,
  type PrepareJob,
  type PublicationSources,
  type Requester,
  type RunDependencies,
} from './regulatory/index.ts';

export function insightHandlers(deps: InsightDependencies) {
  const definitions = definitionHandlers(deps);
  const dashboards = dashboardHandlers(deps);
  return {
    ...definitions,
    ...disclosureHandlers(deps),
    ...monitoringHandlers(deps),
    ...reportHandlers(deps),
    ...dashboards,
    ...readyMadeHandlers(deps, { ...definitions, ...dashboards }),
    ...scheduleHandlers(deps),
    // The registry holds no tenant data.
    listDataContracts: () => Promise.resolve(dataContractList()),
  };
}
