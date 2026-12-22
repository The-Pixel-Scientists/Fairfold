// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The privacy module's server entry point (ADR 0016). `privacyHandlers` is
// for apps/api/src/modules.ts alone, which registers the routes. Its
// `replay*` functions answer a replayed idempotent request without a second
// view event. `privacySubjectRules` is for the platform's audit writer alone.
// `privacyErasure` serves erasure. `privacyRepoint` is privacy's entry in the party re-point registry.
// `privacySubjectData` serves subject access, which runs as app_worker (migration 0120).
// `scanRequestReminders` and `sendRequestReminder` are the worker's emailed
// reminders of a rights request's due date (migration 0390).

import { breachHandlers } from './breaches/handlers.ts';
import type { PrivacyDependencies } from './context.ts';
import { dpiaHandlers } from './dpias/handlers.ts';
import { clockHandlers } from './requests/clock.ts';
import { processingHandlers } from './processing/handlers.ts';
import { requestHandlers } from './requests/handlers.ts';
import { taskHandlers } from './requests/tasks.ts';
import { rightsHandlers } from './rights/handlers.ts';

export type { PrivacyContext, PrivacyDependencies } from './context.ts';
export type { RightsContext, SubjectRights } from './rights/subject-rights.ts';
export { privacySubjectRules } from './audit.ts';
export { privacyErasure } from './erasure.ts';
export { privacyRepoint } from './repoint.ts';
export { privacySubjectData } from './subject-data.ts';
export { privacyWarehouse } from './warehouse.ts';
export { overviewHandlers, type ConsentCounts } from './overview/handlers.ts';
export {
  REMIND_DAYS,
  reminderKind,
  requestReminderEmail,
  scanRequestReminders,
  sendRequestReminder,
  type RequestReminderDependencies,
} from './requests/reminders.ts';

export function privacyHandlers(deps: PrivacyDependencies) {
  return {
    ...requestHandlers(deps),
    ...clockHandlers(deps),
    ...taskHandlers(deps),
    ...breachHandlers(deps),
    ...dpiaHandlers(deps),
    ...rightsHandlers(deps),
    ...processingHandlers(deps),
  };
}
