// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Risk signals, ratings, incomes and the check queue. `riskHandlers` serves
// their routes, for apps/api/src/modules/assure.ts alone.

export { riskHandlers, type RiskDependencies } from './handlers.ts';
export type { ApplicationFacts, Report } from './signals.ts';
