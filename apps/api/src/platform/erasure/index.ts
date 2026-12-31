// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The erasure routes and job (ADR 0027), matched with their contracts.

import type { JobSender } from '@pixel-scientists/db/jobs';
import {
  readContactGrants,
  readErasureRequest,
  requestErasure,
  type ErasureHold,
} from '@pixel-scientists/domain/platform/subject-access';

import type { TenantTransaction } from '../../database.ts';
import { route, type Route } from '../../routes/register.ts';
import {
  contactGrantsHandler,
  readErasureRequestHandler,
  replayErasureRequest,
  requestErasureHandler,
  type ErasureAuth,
} from './request.ts';

export const erasureRoutes = (
  jobs: JobSender,
  held: ErasureHold<TenantTransaction>,
  auth: ErasureAuth,
): readonly Route[] => [
  route(requestErasure, requestErasureHandler(jobs, held, auth), { replay: replayErasureRequest }),
  route(readErasureRequest, readErasureRequestHandler),
  route(readContactGrants, contactGrantsHandler),
];

export { erasureJob, erasureQueue, type ErasureDependencies } from './job.ts';
export type { ErasureAuth };
export { reapplyErasures, ToolFailed, type Reapplied } from './reapply.ts';
export { heldBy, runErasure, type Contribution } from './registry.ts';
