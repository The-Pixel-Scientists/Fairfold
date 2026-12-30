// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs, useCan } from '@pixel-scientists/ui';

import {
  ACCOUNTS_PATH,
  BANK_PATH,
  LEDGER_EXPORT_PATH,
  LEDGER_PATH,
  OWED_PATH,
  PAYEES_PATH,
  PAYMENTS_PATH,
} from './paths.ts';

/** The way between Payments' own pages, under the title of each. */
export function PaymentsSections() {
  const payments = useCan('finance.payments.read');
  const payees = useCan('finance.payees.read');
  const sections = [
    { to: PAYMENTS_PATH, label: 'Waiting to be paid', shown: true },
    { to: LEDGER_PATH, label: 'Payments ledger', shown: payments },
    { to: BANK_PATH, label: 'Match to your bank', shown: payments },
    { to: PAYEES_PATH, label: 'Payees and bank details', shown: payees },
    { to: OWED_PATH, label: 'Money owed to you', shown: payments },
    { to: ACCOUNTS_PATH, label: 'Your accounts package', shown: payments },
    { to: LEDGER_EXPORT_PATH, label: 'Export for your ledger', shown: payments },
  ];
  return <SectionTabs label="Payments sections" sections={sections.filter(({ shown }) => shown)} />;
}
