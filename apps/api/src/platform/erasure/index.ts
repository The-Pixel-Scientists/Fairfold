// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The erasure routes and job (ADR 0027), matched with their contracts.

import type { JobSender } from '@pixel-scientists/db/jobs';
import {
  readErasurePreview,
  readContactGrants,
  readErasureRequest,
  requestErasure,
  type ErasureHold,
} from '@pixel-scientists/domain/platform/subject-access';

import type { TenantTransaction } from '../../database.ts';
import { route, type Route } from '../../routes/register.ts';
import type { Contribution } from './registry.ts';
import {
  erasurePreviewHandler,
  contactGrantsHandler,
  readErasureRequestHandler,
  replayErasureRequest,
  requestErasureHandler,
  type ErasureAuth,
  type RightsRequests,
} from './request.ts';

export const erasureRoutes = (
  jobs: JobSender,
  held: ErasureHold<TenantTransaction>,
  auth: ErasureAuth,
  contributions: () => readonly Contribution[],
  requests: RightsRequests,
): readonly Route[] => [
  route(readErasurePreview, erasurePreviewHandler(held, contributions, requests)),
  route(requestErasure, requestErasureHandler(jobs, held, auth, requests), {
    replay: replayErasureRequest,
  }),
  route(readErasureRequest, readErasureRequestHandler),
  route(readContactGrants, contactGrantsHandler),
];

export { erasureJob, erasureQueue, type ErasureDependencies } from './job.ts';
export type { ErasureAuth };
export { reapplyErasures, ToolFailed, type Reapplied } from './reapply.ts';
export { heldBy, runErasure, type Contribution } from './registry.ts';
