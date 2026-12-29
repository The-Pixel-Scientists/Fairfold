// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fund Accounting's staff screens: funds and what each has left, budgets by
// period, the funds each award draws on, charges, donors' statements and
// moves between budgets. The console opens `/funds` with the default
// export, a page that loads when someone first opens the section;
// `fundsConsoleRoutes` adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  AWARDS_PATH,
  BUDGETS_PATH,
  CHARGES_PATH,
  MOVES_PATH,
  NEW_FUND_PATH,
  NEW_MOVE_PATH,
  SETTINGS_PATH,
} from './paths.ts';

/** Only real ids are the addresses of records, so typing mistakes never reach the API. */
const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const fundsConsoleRoutes: readonly RouteDefinition[] = [
  { path: NEW_FUND_PATH, title: 'Add a fund', load: () => import('./FundFormPage.tsx') },
  { path: BUDGETS_PATH, title: 'Budgets', load: () => import('./BudgetsPage.tsx') },
  {
    path: AWARDS_PATH,
    title: 'Awards, projects and their funds',
    load: () => import('./AwardsPage.tsx'),
  },
  {
    path: `${AWARDS_PATH}/:awardId`,
    title: 'Funds for an award or a project',
    params: ids,
    load: () => import('./AwardFundsPage.tsx'),
  },
  { path: MOVES_PATH, title: 'Moves between budgets', load: () => import('./MovesPage.tsx') },
  { path: NEW_MOVE_PATH, title: 'Move money', load: () => import('./NewMovePage.tsx') },
  {
    path: `${MOVES_PATH}/:moveId`,
    title: 'Move between budgets',
    named: true,
    params: ids,
    load: () => import('./MovePage.tsx'),
  },
  {
    path: CHARGES_PATH,
    title: 'Charges for looking after funds',
    load: () => import('./ChargesPage.tsx'),
  },
  { path: SETTINGS_PATH, title: 'Fund settings', load: () => import('./SettingsPage.tsx') },
  {
    path: '/funds/:fundId',
    title: 'Fund',
    params: ids,
    load: () => import('./FundPage.tsx'),
  },
  {
    path: '/funds/:fundId/change',
    title: 'Change a fund',
    params: ids,
    load: () => import('./FundFormPage.tsx'),
  },
  {
    path: '/funds/:fundId/statement',
    title: "Donor's statement",
    params: ids,
    load: () => import('./StatementPage.tsx'),
  },
];

export { default } from './Landing.tsx';
export { AwardFundsPanel, ProjectFundsPanel } from './AwardFundsPanel.tsx';
export { DonorViewPanel } from './DonorViews.tsx';
