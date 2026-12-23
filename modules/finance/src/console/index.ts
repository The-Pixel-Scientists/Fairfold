// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The finance module's staff screens: the payments waiting, payment runs and
// payees' bank details. The console opens `/payments` with the default
// export, a page that loads when someone first opens the section;
// `financeConsoleRoutes` adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import { LEDGER_EXPORT_PATH, LEDGER_PATH, PAYEES_PATH } from './paths.ts';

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
];

export { default } from './PaymentsPage.tsx';
export { OrganisationPaymentsPanel } from './PaymentsMade.tsx';
