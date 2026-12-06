// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The engage module's staff screens: mailings, who each goes to, sending
// and what became of it. The console opens `/communications` with the
// default export, a page that loads when someone first opens the section;
// `engageConsoleRoutes` adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import { NEW_MAILING_PATH } from './paths.ts';

/** Only real ids are the addresses of mailings, so `/communications/new` and typing mistakes never reach them. */
const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const engageConsoleRoutes: readonly RouteDefinition[] = [
  {
    path: NEW_MAILING_PATH,
    title: 'New mailing',
    load: () => import('./NewMailingPage.tsx'),
  },
  {
    path: '/communications/:mailingId',
    title: 'Mailing',
    params: ids,
    load: () => import('./MailingPage.tsx'),
  },
  {
    path: '/communications/:mailingId/edit',
    title: 'Edit mailing',
    params: ids,
    load: () => import('./EditMailingPage.tsx'),
  },
];

export { default } from './Landing.tsx';
