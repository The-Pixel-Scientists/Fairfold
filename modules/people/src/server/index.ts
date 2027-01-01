// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people module's server entry point (ADR 0016). `peopleHandlers` and
// the contributions are for the API's composition alone
// (apps/api/src/modules/people.ts), which registers the routes and the
// worker's jobs. `peopleApprovalKinds` is for the platform's approvals,
// `peopleSubjectRules` for its audit writer, and the monitoring counts for
// Reporting, which holds back small groups.

import { candidateHandlers } from './candidates.ts';
import type { PeopleDependencies } from './context.ts';
import { interviewHandlers } from './interviews.ts';
import { monitoringHandlers } from './monitoring.ts';
import { offerHandlers } from './offers.ts';
import { overviewHandlers } from './overview.ts';
import { portalHandlers } from './portal.ts';
import { referenceHandlers } from './references.ts';
import { scoringHandlers } from './scoring.ts';
import { settingsHandlers } from './settings.ts';
import { vacancyHandlers } from './vacancies.ts';
import { vacancyStatusHandlers } from './vacancy-status.ts';

export function peopleHandlers(deps: PeopleDependencies) {
  const { handlers: candidates, requireNamed } = candidateHandlers(deps);
  return {
    ...settingsHandlers(deps),
    ...vacancyHandlers(deps).handlers,
    ...vacancyStatusHandlers(deps),
    ...candidates,
    ...offerHandlers(deps),
    ...referenceHandlers(deps),
    ...interviewHandlers(deps).handlers,
    ...scoringHandlers(deps),
    ...overviewHandlers(deps),
    ...portalHandlers(deps),
    ...monitoringHandlers(deps),
    requireNamed,
  };
}

export { peopleApprovalKinds } from './approvals.ts';
export { peopleSubjectRules } from './audit.ts';
export { appliedJobs, blindResponses } from './blind.ts';
export { panelCalendar } from './calendar.ts';
export { clearDueCandidates } from './clearing.ts';
export type { PeopleContext, PeopleDependencies } from './context.ts';
export { peopleErasure } from './erasure.ts';
export {
  recruitmentMonitoringCounts,
  recruitmentMonitoringYears,
  recruitmentYearOf,
} from './monitoring-counts.ts';
export { offerCheckChange, questionsChange, sheetChange } from './last-changes.ts';
export { sendCandidateNotice } from './notices.ts';
export { refereeHandlers } from './references.ts';
export type { RefereeLink } from './references.ts';
export { peopleRepoint } from './repoint.ts';
export { peopleSearch } from './search.ts';
export { peopleSubjectData } from './subject-data.ts';
export { peopleWarehouse } from './warehouse.ts';
