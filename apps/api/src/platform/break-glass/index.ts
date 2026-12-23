// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The emergency access routes (ADR 0037), matched with their contracts.

import { breakGlassRoutes as routes } from '@pixel-scientists/domain/platform/team';

import { ApiError } from '../../problems.ts';
import { route, type Route } from '../../routes/register.ts';
import { breakGlassHandlers, type BreakGlassDependencies } from './handlers.ts';

export { accessAlertJobs } from './alerts.ts';
export type { RestrictedRecord } from './record.ts';
export { reasonSeal, type ReasonSeal } from './seal.ts';

const notFound = () => new ApiError(404, undefined, { reason: 'not_found' });

export function breakGlassRouteList(deps: BreakGlassDependencies): readonly Route[] {
  const handlers = breakGlassHandlers(deps);
  return [
    route(routes.openBreakGlass, handlers.open, {
      replay: ({ tx, context, id }) =>
        id === null ? Promise.reject(notFound()) : handlers.ownGrant(tx, id, context.membership.id),
    }),
    route(routes.listOwnBreakGlass, handlers.listOwn),
    route(routes.listBreakGlassQueue, handlers.listQueue),
    route(routes.readBreakGlassReview, handlers.readReview),
    route(routes.reviewBreakGlass, handlers.review, {
      replay: async ({ tx, input }) =>
        (await handlers.reviewOf(tx, input.params.grantId)) ?? Promise.reject(notFound()),
    }),
    route(routes.listUnreachedRecords, handlers.listUnreached),
    route(routes.handOnRecord, handlers.handOn),
  ];
}
