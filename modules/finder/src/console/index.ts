// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The finder module's staff screens (ADR 0087). The console opens
// `/bid-manager` with the default export, a page that loads when someone
// first opens the section; `finderConsoleRoutes` adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  ANSWERS_PATH,
  BIDS_PATH,
  BOARD_PATH,
  FIGURES_PATH,
  FUNDERS_PATH,
  FUNDS_PATH,
  NEW_BID_PATH,
  SETTINGS_PATH,
  SUGGESTIONS_PATH,
} from './paths.ts';

/** Only real ids are the addresses of records, so typing mistakes never reach them. */
const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const finderConsoleRoutes: readonly RouteDefinition[] = [
  { path: BIDS_PATH, title: 'Bids', load: () => import('./BidsPage.tsx') },
  { path: BOARD_PATH, title: 'Board', load: () => import('./BoardPage.tsx') },
  { path: NEW_BID_PATH, title: 'Start a bid', load: () => import('./NewBidPage.tsx') },
  {
    path: '/bid-manager/bids/:bidId',
    title: 'Bid',
    params: ids,
    load: () => import('./BidPage.tsx'),
  },
  {
    path: '/bid-manager/bids/:bidId/edit',
    title: 'Change a bid',
    params: ids,
    load: () => import('./EditBidPage.tsx'),
  },
  { path: FUNDERS_PATH, title: 'Funders', load: () => import('./FundersPage.tsx') },
  {
    path: '/bid-manager/funders/:funderId',
    title: 'Funder',
    params: ids,
    load: () => import('./FunderPage.tsx'),
  },
  { path: SUGGESTIONS_PATH, title: 'Find funders', load: () => import('./SuggestionsPage.tsx') },
  { path: FUNDS_PATH, title: 'Funds', load: () => import('./FundsPage.tsx') },
  {
    path: '/bid-manager/funds/:fundId',
    title: 'Fund',
    params: ids,
    load: () => import('./FundPage.tsx'),
  },
  { path: ANSWERS_PATH, title: 'Answers', load: () => import('./AnswersPage.tsx') },
  {
    path: '/bid-manager/answers/:answerId',
    title: 'Answer',
    params: ids,
    load: () => import('./AnswerPage.tsx'),
  },
  { path: FIGURES_PATH, title: 'Figures', load: () => import('./FiguresPage.tsx') },
  { path: SETTINGS_PATH, title: 'Settings', load: () => import('./SettingsPage.tsx') },
];

export { default } from './Landing.tsx';
export { OrganisationBidsPanel } from './OrganisationBidsPanel.tsx';
