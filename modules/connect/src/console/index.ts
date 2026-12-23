// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's staff screens: API clients, webhooks and agent access on one
// page, a webhook's delivery log, and the page where a member approves an
// agent. The console opens `/integrations` with the default export, a page
// that loads when someone first opens the section; `connectConsoleRoutes`
// adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import { AUTHORISE_PATH } from './paths.ts';

/** Only a real id is the address of a webhook, so a typing mistake never reaches the page. */
const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const connectConsoleRoutes: readonly RouteDefinition[] = [
  {
    path: AUTHORISE_PATH,
    title: 'Connect an AI agent',
    load: () => import('./AuthorisePage.tsx'),
  },
  {
    path: '/integrations/webhooks/:webhookId/deliveries',
    title: 'Webhook deliveries',
    named: true,
    params: ids,
    load: () => import('./DeliveriesPage.tsx'),
  },
];

export { default } from './Landing.tsx';
