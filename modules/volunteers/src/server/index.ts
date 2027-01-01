// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The volunteers module's server entry point (ADR 0016). `volunteersHandlers`
// and the contributions are for the API's composition alone
// (apps/api/src/modules/volunteers.ts), which registers the routes and the
// worker's jobs. `volunteersApprovalKinds` is for the platform's approvals
// and `volunteersSubjectRules` for its audit writer.

import type { VolunteersDependencies } from './context.ts';
import { evidenceListing } from './evidence-list.ts';
import { expenseHandlers } from './expenses.ts';
import { hoursHandlers } from './hours.ts';
import { importHandlers } from './imports.ts';
import { overviewHandlers } from './overview.ts';
import { peopleHandlers } from './people.ts';
import { portalHandlers } from './portal.ts';
import { roleHandlers } from './roles.ts';
import { settingsHandlers } from './settings.ts';
import { shiftHandlers } from './shifts.ts';

export type { PersonLabel, VolunteersContext, VolunteersDependencies } from './context.ts';
export { volunteersApprovalKinds } from './approvals.ts';
export { volunteersSubjectRules } from './audit.ts';
export { volunteersErasure } from './erasure.ts';
export {
  scanVolunteerReminders,
  sendVolunteerReminder,
  volunteerReminderEmail,
  type VolunteerReminderDependencies,
} from './reminders.ts';
export { sendVolunteerNotice, volunteerNoticeEmail } from './notices.ts';
export { volunteersRepoint } from './repoint.ts';
export { attendanceChange } from './shifts.ts';
export { volunteersSearch } from './search.ts';
export { volunteersSubjectData } from './subject-data.ts';
export { volunteersWarehouse } from './warehouse.ts';

export function volunteersHandlers(deps: VolunteersDependencies) {
  return {
    ...settingsHandlers(deps),
    ...roleHandlers(deps),
    ...peopleHandlers(deps).handlers,
    ...importHandlers(deps),
    ...evidenceListing(deps).handlers,
    ...shiftHandlers(deps).handlers,
    ...hoursHandlers(deps),
    ...expenseHandlers(deps),
    ...overviewHandlers(deps),
    ...portalHandlers(deps),
  };
}
