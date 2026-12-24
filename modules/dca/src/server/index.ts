// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Activities' server entry point (ADR 0016, ADR 0074). `dcaHandlers` is
// for apps/api/src/modules/dca.ts alone, which registers the routes and
// tells the module about awards, frameworks and payments.

import { agreementHandlers } from './agreements.ts';
import { purchaseHandlers } from './buying.ts';
import type { DcaDependencies } from './context.ts';
import { documentHandlers } from './documents.ts';
import { overviewHandlers } from './overview.ts';
import { projectHandlers } from './projects.ts';
import { reportHandlers } from './report.ts';
import { settingsHandlers } from './settings.ts';
import { supportHandlers } from './support.ts';

export { dcaApprovalKinds } from './approvals.ts';
export { dcaSubjectRules } from './audit.ts';
export type { AwardFacts, DcaContext, DcaDependencies, PaymentStanding } from './context.ts';
export { dcaErasure } from './erasure.ts';
export { dcaRepoint } from './repoint.ts';
export { dcaSearch } from './search.ts';
export { dcaSubjectData } from './subject-data.ts';
export { projectTasks } from './tasks.ts';
export { projectFrameworks } from './outcomes.ts';
export { projectUses, type ProjectUse } from './uses.ts';
export { dcaWarehouse } from './warehouse.ts';

export function dcaHandlers(deps: DcaDependencies) {
  return {
    ...settingsHandlers(deps),
    ...projectHandlers(deps),
    ...documentHandlers(deps),
    ...purchaseHandlers(deps),
    ...agreementHandlers(deps),
    ...supportHandlers(deps),
    ...reportHandlers(deps),
    ...overviewHandlers(deps),
  };
}
