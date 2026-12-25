// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every privacy route (ADR 0004): for staff in the console over the whole
// tenant, and for a person in the portal over the requests they sent. There
// is no public route; while the tool is off for a tenant, every route
// answers 404 (ADR 0024).

import { breachRoutes } from './breaches.ts';
import { consentRoutes } from './consent.ts';
import { dpiaRoutes } from './dpias.ts';
import { legalHoldRoutes } from './holds.ts';
import { overviewRoutes } from './overview.ts';
import { requestFileRoutes } from './files.ts';
import { portalRequestRoutes } from './portal-requests.ts';
import { processingRoutes } from './processing.ts';
import { rightsRequestRoutes } from './requests.ts';
import { subjectActionRoutes } from './subject-actions.ts';
import { requestTaskRoutes } from './tasks.ts';

export const privacyRoutes = {
  ...rightsRequestRoutes,
  ...requestTaskRoutes,
  ...subjectActionRoutes,
  ...portalRequestRoutes,
  ...requestFileRoutes,
  ...legalHoldRoutes,
  ...breachRoutes,
  ...dpiaRoutes,
  ...processingRoutes,
  ...consentRoutes,
  ...overviewRoutes,
} as const;
