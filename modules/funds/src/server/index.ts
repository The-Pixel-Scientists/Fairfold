// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fund Accounting's server entry point (ADR 0016, ADR 0072).
// `fundsHandlers` is for apps/api/src/modules/funds.ts alone, which
// registers the routes and tells the module what draws on its funds.

import { budgetHandlers } from './budgets.ts';
import { chargeHandlers } from './charges.ts';
import type { FundsDependencies } from './context.ts';
import { donorViewHandlers } from './donor-views.ts';
import { entryHandlers } from './entries.ts';
import { figureHandlers } from './figures.ts';
import { fundHandlers } from './funds.ts';
import { moveHandlers } from './moves.ts';
import { overviewHandlers } from './overview.ts';
import { periodHandlers } from './periods.ts';
import { settingsHandlers } from './settings.ts';
import { statementHandlers } from './statement.ts';
import { useHandlers } from './uses.ts';

export { fundsApprovalKinds } from './approvals.ts';
export { fundsSubjectRules } from './audit.ts';
export type {
  FundsContext,
  FundsDependencies,
  SourceIncome,
  SourceUse,
  UseSource,
} from './context.ts';
export { fundsErasure } from './erasure.ts';
export { allocationChange, budgetChange } from './last-changes.ts';
export { namedFunds, type FundName } from './names.ts';
export { fundParts, type FundPart } from './parts.ts';
export { fundsRepoint } from './repoint.ts';
export { fundsSearch } from './search.ts';
export { fundsSubjectData } from './subject-data.ts';
export { fundTasks } from './tasks.ts';
export { fundsWarehouse } from './warehouse.ts';

export function fundsHandlers(deps: FundsDependencies) {
  return {
    ...settingsHandlers(deps),
    ...periodHandlers(deps),
    ...fundHandlers(deps),
    ...figureHandlers(deps),
    ...entryHandlers(deps),
    ...chargeHandlers(deps),
    ...donorViewHandlers(deps),
    ...statementHandlers(deps),
    ...budgetHandlers(deps),
    ...useHandlers(deps),
    ...moveHandlers(deps),
    ...overviewHandlers(deps),
  };
}
