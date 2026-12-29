// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The finance module's staff screens: the payments waiting, payment runs and
// payees' bank details. The console opens `/payments` with the default
// export, a page that loads when someone first opens the section;
// `financeConsoleRoutes` adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  ACCOUNTS_CODES_PATH,
  ACCOUNTS_CONNECTED_PATH,
  ACCOUNTS_FILES_PATH,
  ACCOUNTS_LAYOUT_PATH,
  ACCOUNTS_PATH,
  ACCOUNTS_RECORDS_PATH,
  ACCOUNTS_SETTINGS_PATH,
  BANK_PATH,
  LEDGER_EXPORT_PATH,
  LEDGER_PATH,
  NEW_OWED_PATH,
  OWED_PATH,
  OWED_SETTINGS_PATH,
  PAYEES_PATH,
} from './paths.ts';

/** Only real ids are the addresses of runs and payees, so typing mistakes never reach the API. */
const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const financeConsoleRoutes: readonly RouteDefinition[] = [
  { path: LEDGER_PATH, title: 'Payments ledger', load: () => import('./LedgerPage.tsx') },
  {
    path: LEDGER_EXPORT_PATH,
    title: 'Export for your ledger',
    load: () => import('./LedgerExportPage.tsx'),
  },
  { path: BANK_PATH, title: 'Match to your bank', load: () => import('./BankPage.tsx') },
  { path: PAYEES_PATH, title: 'Payees and bank details', load: () => import('./PayeesPage.tsx') },
  {
    path: `${PAYEES_PATH}/:partyId`,
    title: 'Payee bank details',
    named: true,
    params: ids,
    load: () => import('./PayeePage.tsx'),
  },
  {
    path: '/payments/runs/:runId',
    title: 'Payment run',
    named: true,
    params: ids,
    load: () => import('./RunPage.tsx'),
  },
  {
    path: '/payments/runs/:runId/remittance',
    title: 'Remittance advice',
    named: true,
    params: ids,
    load: () => import('./RemittancePage.tsx'),
  },
  { path: OWED_PATH, title: 'Money owed to you', load: () => import('./OwedPage.tsx') },
  { path: NEW_OWED_PATH, title: 'Record money owed', load: () => import('./OwedFormPage.tsx') },
  {
    path: OWED_SETTINGS_PATH,
    title: 'Kinds and reminders',
    load: () => import('./OwedSettingsPage.tsx'),
  },
  {
    path: `${OWED_PATH}/:owedId`,
    title: 'Money owed to you',
    params: ids,
    load: () => import('./OwedRecordPage.tsx'),
  },
  { path: ACCOUNTS_PATH, title: 'Your accounts package', load: () => import('./AccountsPage.tsx') },
  {
    path: ACCOUNTS_SETTINGS_PATH,
    title: 'Accounts link settings',
    load: () => import('./AccountsSettingsPage.tsx'),
  },
  {
    path: ACCOUNTS_CONNECTED_PATH,
    title: 'Finish linking your accounts',
    load: () => import('./AccountsConnectedPage.tsx'),
  },
  {
    path: ACCOUNTS_RECORDS_PATH,
    title: 'Records sent',
    load: () => import('./AccountsRecordsPage.tsx'),
  },
  {
    path: `${ACCOUNTS_RECORDS_PATH}/:recordId`,
    title: 'Record in your accounts',
    params: ids,
    load: () => import('./AccountsRecordPage.tsx'),
  },
  {
    path: ACCOUNTS_CODES_PATH,
    title: 'Your account codes',
    load: () => import('./AccountsCodesPage.tsx'),
  },
  {
    path: ACCOUNTS_LAYOUT_PATH,
    title: 'Layout of the file',
    load: () => import('./AccountsLayoutPage.tsx'),
  },
  {
    path: ACCOUNTS_FILES_PATH,
    title: 'Files for your accounts',
    load: () => import('./AccountsFilesPage.tsx'),
  },
  {
    path: `${ACCOUNTS_FILES_PATH}/:fileId`,
    title: 'File for your accounts',
    params: ids,
    load: () => import('./AccountsFilePage.tsx'),
  },
];

export { default } from './PaymentsPage.tsx';
export { GrantOwedPanel } from './GrantOwedPanel.tsx';
export { OrganisationPaymentsPanel } from './PaymentsMade.tsx';
