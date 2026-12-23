// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every forms route (ADR 0004): staff in the console, signed-in respondents
// in the portal, and anyone on a public form.

import { formRoutes } from './forms.ts';
import { libraryRoutes } from './library.ts';
import { portalFormRoutes } from './portal.ts';
import { publicFormRoutes } from './public.ts';
import { consoleResponseRoutes } from './responses.ts';
import { sharingRoutes } from './sharing.ts';
import { templateRoutes } from './templates.ts';

export const formsRoutes = {
  ...formRoutes,
  ...libraryRoutes,
  ...sharingRoutes,
  ...templateRoutes,
  ...consoleResponseRoutes,
  ...portalFormRoutes,
  ...publicFormRoutes,
} as const;
