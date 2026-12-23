// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's staff screens. `fieldPhoneRoute` is the page that works on
// a phone without a signal (ADR 0080); the console opens it outside its
// member screen, since there may be no session. The rest are the office's:
// what needs doing, everything sent, the phones and the rules they keep.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import { DEVICES_PATH, FIELD_SETTINGS_PATH, PHONE_PATH, SENDS_PATH } from './paths.ts';

const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const fieldPhoneRoute: RouteDefinition = {
  path: PHONE_PATH,
  title: 'Field App',
  load: () => import('./phone/PhonePage.tsx'),
};

export const fieldConsoleRoutes: readonly RouteDefinition[] = [
  { path: SENDS_PATH, title: 'Sent from phones', load: () => import('./SendsPage.tsx') },
  {
    path: `${SENDS_PATH}/:submissionId`,
    title: 'Sent from a phone',
    params: ids,
    load: () => import('./SendPage.tsx'),
  },
  { path: DEVICES_PATH, title: 'Phones', load: () => import('./DevicesPage.tsx') },
  {
    path: FIELD_SETTINGS_PATH,
    title: 'Field App settings',
    load: () => import('./SettingsPage.tsx'),
  },
];

export { default } from './Landing.tsx';
