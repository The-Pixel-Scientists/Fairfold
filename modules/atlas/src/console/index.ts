// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The atlas module's staff screens (ADR 0086). The console opens
// `/funding-map` with the default export, a page that loads when someone
// first opens the section; `atlasConsoleRoutes` adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  COMPARE_PATH,
  FUNDERS_PATH,
  GAPS_PATH,
  GRANTS_PATH,
  MAP_PATH,
  SETTINGS_PATH,
  SOURCES_PATH,
  THEMES_PATH,
} from './paths.ts';

/** Only real ids are the addresses of records, so typing mistakes never reach them. */
const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const atlasConsoleRoutes: readonly RouteDefinition[] = [
  { path: MAP_PATH, title: 'Map', load: () => import('./MapPage.tsx') },
  { path: COMPARE_PATH, title: 'Places and causes', load: () => import('./ComparePage.tsx') },
  { path: GAPS_PATH, title: 'Gaps', load: () => import('./GapsPage.tsx') },
  {
    path: '/funding-map/gaps/:gapId',
    title: 'Gap',
    params: ids,
    load: () => import('./GapPage.tsx'),
  },
  { path: FUNDERS_PATH, title: 'Funders', load: () => import('./FundersPage.tsx') },
  {
    path: '/funding-map/funders/:funderId',
    title: 'Funder',
    params: ids,
    load: () => import('./FunderPage.tsx'),
  },
  { path: GRANTS_PATH, title: 'Grants', load: () => import('./GrantsPage.tsx') },
  {
    path: '/funding-map/grants/:grantId',
    title: 'Grant',
    params: ids,
    load: () => import('./GrantPage.tsx'),
  },
  {
    path: '/funding-map/organisations/:organisationId',
    title: 'Who else funds an organisation',
    params: ids,
    load: () => import('./OrganisationFundingPage.tsx'),
  },
  { path: SOURCES_PATH, title: 'Where it comes from', load: () => import('./SourcesPage.tsx') },
  { path: THEMES_PATH, title: 'Themes', load: () => import('./ThemesPage.tsx') },
  { path: SETTINGS_PATH, title: 'Settings', load: () => import('./SettingsPage.tsx') },
];

export { ApplicationFundingPanel, OrganisationFundingPanel } from './OrganisationFundingPanel.tsx';
export { default } from './Landing.tsx';
