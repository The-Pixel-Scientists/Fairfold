// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Case Management's server entry point (ADR 0016, ADR 0081). `caseHandlers`
// is for apps/api/src/modules/cases.ts alone, which registers the routes and
// the reach of `cases.case`. The rest serve the platform.

import { accessHandlers } from './access.ts';
import { calendarHandlers } from './calendar.ts';
import type { CaseContext, CaseDependencies } from './context.ts';
import { overviewHandlers } from './overview.ts';
import { readHandlers } from './read.ts';
import { settingsHandlers } from './settings.ts';
import { stepHandlers } from './steps.ts';
import { workHandlers } from './work.ts';

export type {
  CaseContext,
  CaseDependencies,
  FormResponse,
  Framework,
  Reach,
  Team,
} from './context.ts';
export { serviceFigures, type ServiceFigures } from './figures.ts';
export {
  casesErasure,
  casesRepoint,
  casesSubjectData,
  casesSubjectRules,
  casesWarehouse,
  eraseCases,
} from './platform.ts';
export { scanAppointments, sendReminder } from './reminders.ts';

export function caseHandlers<Context extends CaseContext>(deps: CaseDependencies<Context>) {
  const read = readHandlers(deps);
  const access = accessHandlers(deps, read);
  return {
    ...settingsHandlers(deps),
    ...overviewHandlers(deps),
    ...read,
    ...access,
    ...calendarHandlers(deps),
    ...stepHandlers(deps, read, access),
    ...workHandlers(deps, read, access),
  };
}
