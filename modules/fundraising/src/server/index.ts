// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fundraising's server entry point (ADR 0016, ADR 0075).
// `fundraisingHandlers` is for apps/api/src/modules/fundraising.ts alone,
// which registers the routes and tells the module about the shared record,
// consent, funds and email.

import { askHandlers } from './asks.ts';
import { campaignHandlers } from './campaigns.ts';
import { claimHandlers } from './claims.ts';
import type { FundraisingDependencies } from './context.ts';
import { declarationHandlers } from './declarations.ts';
import { giftHandlers } from './gifts.ts';
import { importHandlers } from './imports.ts';
import { legacyHandlers } from './legacies.ts';
import { letterHandlers } from './letters.ts';
import { overviewHandlers } from './overview.ts';
import { promiseHandlers } from './promises.ts';
import { settingsHandlers } from './settings.ts';
import { supporterHandlers } from './supporters.ts';

export { fundraisingSubjectRules } from './audit.ts';
export type {
  ConsentState,
  ContactPerson,
  FundraisingContext,
  FundraisingDependencies,
} from './context.ts';
export { fundraisingErasure } from './erasure.ts';
export { sendLetter, type LetterJobDependencies, type SendOutcome } from './letters.ts';
export {
  fundIncome,
  moneyIn,
  type FundIncome,
  type MoneyIn,
  type MoneyInLine,
  type MoneyInLineKind,
  type MoneyInSource,
} from './income.ts';
export { fundraisingRepoint } from './repoint.ts';
export { fundraisingSearch } from './search.ts';
export { fundraisingSubjectData } from './subject-data.ts';
export { askTasks } from './tasks.ts';
export { fundraisingWarehouse } from './warehouse.ts';

export function fundraisingHandlers(deps: FundraisingDependencies) {
  return {
    ...settingsHandlers(deps),
    ...giftHandlers(deps),
    ...importHandlers(deps),
    ...promiseHandlers(deps),
    ...legacyHandlers(deps),
    ...campaignHandlers(deps),
    ...askHandlers(deps),
    ...supporterHandlers(deps),
    ...declarationHandlers(deps),
    ...claimHandlers(deps),
    ...letterHandlers(deps),
    ...overviewHandlers(deps),
  };
}
