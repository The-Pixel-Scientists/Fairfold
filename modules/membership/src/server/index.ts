// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The membership module's server entry point (ADR 0016). `membershipHandlers`,
// the notice sender, the daily scan and the contributions are for the API's
// composition alone (apps/api/src/modules/membership.ts), which registers
// the routes and the worker's jobs. `membershipSubjectRules` is for the
// platform's audit writer.

import { applicationHandlers } from './applications.ts';
import { helpers, type MembershipDependencies } from './context.ts';
import { developmentHandlers } from './development.ts';
import { memberEventHandlers } from './events.ts';
import { figuresHandlers } from './figures.ts';
import { importHandlers } from './imports.ts';
import { memberHandlers } from './members.ts';
import { moneyHandlers } from './money.ts';
import { overviewHandlers } from './overview.ts';
import { ownChanges } from './own-changes.ts';
import { portalDevelopmentHandlers } from './portal-development.ts';
import { portalHandlers } from './portal.ts';
import { reviewHandlers } from './reviews.ts';
import { settingsHandlers } from './settings.ts';

export type { MembershipContext, MembershipDependencies, SharedEvent } from './context.ts';
export { membershipApprovalKinds } from './approvals.ts';
export { membershipSubjectRules } from './audit.ts';
export { scanMemberships, type ScanInput } from './daily.ts';
export { publicDirectory, publicMembership } from './directory.ts';
export { membershipErasure } from './erasure.ts';
export { memberAttendanceChange } from './events.ts';
export { memberNoticeEmail, sendMemberNotice } from './notices.ts';
export { membershipRepoint } from './repoint.ts';
export { reviewDecisionChange } from './reviews.ts';
export { membershipSubjectData } from './subject-data.ts';
export { membershipWarehouse } from './warehouse.ts';

export function membershipHandlers(deps: MembershipDependencies) {
  const development = portalDevelopmentHandlers(deps);
  return {
    ...overviewHandlers(deps),
    ...figuresHandlers(deps),
    ...settingsHandlers(deps),
    ...memberHandlers(deps).handlers,
    ...importHandlers(deps),
    ...applicationHandlers(deps).handlers,
    ...moneyHandlers(deps).handlers,
    ...memberEventHandlers(deps).handlers,
    ...developmentHandlers(deps).handlers,
    ...reviewHandlers(deps).handlers,
    ...portalHandlers(deps).handlers,
    ...development.handlers,
    /** One file the caller added, for an upload sent again with the same key. */
    readMyEvidence: development.evidenceAgain,
    /** When what the caller keeps on the portal last changed. */
    changed: ownChanges(deps, helpers(deps).today),
  };
}
