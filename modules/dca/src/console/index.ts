// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Activities' staff screens: projects, what they buy, the contracts under
// them, help given to grantees and the report on charitable activities. The
// console opens `/activities` with the default export, a page that loads
// when someone first opens the section; `dcaConsoleRoutes` adds the pages
// under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  BUYING_PATH,
  CONTRACTS_PATH,
  NEW_CONTRACT_PATH,
  NEW_PROJECT_PATH,
  NEW_PURCHASE_PATH,
  REPORT_PATH,
  SETTINGS_PATH,
  SUPPORT_PATH,
} from './paths.ts';

/** Only real ids are the addresses of records, so typing mistakes never reach the API. */
const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const dcaConsoleRoutes: readonly RouteDefinition[] = [
  { path: NEW_PROJECT_PATH, title: 'Add a project', load: () => import('./ProjectFormPage.tsx') },
  {
    path: '/activities/projects/:projectId',
    title: 'Project',
    params: ids,
    load: () => import('./ProjectPage.tsx'),
  },
  {
    path: '/activities/projects/:projectId/change',
    title: 'Change a project',
    params: ids,
    load: () => import('./ProjectFormPage.tsx'),
  },
  { path: BUYING_PATH, title: 'Buying', load: () => import('./BuyingPage.tsx') },
  {
    path: NEW_PURCHASE_PATH,
    title: 'Buy something',
    load: () => import('./PurchaseFormPage.tsx'),
  },
  {
    path: `${BUYING_PATH}/:purchaseId`,
    title: 'Purchase',
    params: ids,
    load: () => import('./PurchasePage.tsx'),
  },
  {
    path: `${BUYING_PATH}/:purchaseId/change`,
    title: 'Change a purchase',
    params: ids,
    load: () => import('./PurchaseFormPage.tsx'),
  },
  { path: CONTRACTS_PATH, title: 'Contracts', load: () => import('./ContractsPage.tsx') },
  {
    path: NEW_CONTRACT_PATH,
    title: 'Record a contract',
    load: () => import('./ContractFormPage.tsx'),
  },
  {
    path: `${CONTRACTS_PATH}/:contractId`,
    title: 'Contract',
    params: ids,
    load: () => import('./ContractPage.tsx'),
  },
  {
    path: `${CONTRACTS_PATH}/:contractId/change`,
    title: 'Change a contract',
    params: ids,
    load: () => import('./ContractFormPage.tsx'),
  },
  { path: SUPPORT_PATH, title: 'Help for grantees', load: () => import('./SupportPage.tsx') },
  { path: REPORT_PATH, title: 'Charitable activities', load: () => import('./ReportPage.tsx') },
  { path: SETTINGS_PATH, title: 'Activities settings', load: () => import('./SettingsPage.tsx') },
];

export { default } from './Landing.tsx';
export { ProjectExtensions } from './extensions.tsx';
export type { ProjectExtension, ProjectPartProps } from './extensions.tsx';
export { GrantSupportPanel } from './GrantSupportPanel.tsx';
