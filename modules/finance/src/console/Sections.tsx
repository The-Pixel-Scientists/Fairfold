// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs, useCan } from '@pixel-scientists/ui';

import { ACCOUNTS_PATH, LEDGER_PATH, OWED_PATH, PAYEES_PATH, PAYMENTS_PATH } from './paths.ts';

/** The way between Payments' own pages, under the title of each, for those who may open them. */
export function Sections() {
  const payments = useCan('finance.payments.read');
  const payees = useCan('finance.payees.read');
  return (
    <SectionTabs
      label="Payments sections"
      sections={[
        { to: PAYMENTS_PATH, label: 'Overview' },
        ...(payments ? [{ to: LEDGER_PATH, label: 'Ledger' }] : []),
        ...(payees ? [{ to: PAYEES_PATH, label: 'Payees' }] : []),
        ...(payments
          ? [
              { to: OWED_PATH, label: 'Money owed to you' },
              { to: ACCOUNTS_PATH, label: 'Accounts package' },
            ]
          : []),
      ]}
    />
  );
}
