// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's server entry point (ADR 0016): the handlers for its routes, its
// audit subject rules, composed by the API in apps/api/src/modules/connect.ts,
// which also holds its queues and makes its credentials.

import { clientHandlers } from './clients.ts';
import type { ConnectDependencies } from './context.ts';
import { webhookHandlers } from './webhooks.ts';

export function connectHandlers(deps: ConnectDependencies) {
  const { liveRow, findRow, ...clients } = clientHandlers(deps);
  return { ...clients, ...webhookHandlers(deps, { ...clients, liveRow, findRow }) };
}

export { connectSubjectRules } from './audit.ts';
export {
  deliveryJobs,
  nextAttemptAt,
  type DeliveryDependencies,
  type PostFailure,
  type PostResult,
  type SignRequest,
} from './delivery.ts';
export { tokenHandlers, type TokenDependencies } from './tokens.ts';
export type { ConnectContext, ConnectDependencies, ListedEvent, Tx } from './context.ts';
