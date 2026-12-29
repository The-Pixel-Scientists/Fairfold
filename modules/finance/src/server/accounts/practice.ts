// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Practice accounts: a made-up package that takes everything it is sent
// and calls nowhere. An organisation tries the link out with it, and the
// demo and the tests run on it. It keeps nothing, so what it says of a
// record follows from the record alone.

import { isJournalKind } from '../../contracts/index.ts';
import type { AccountsClient } from './package.ts';
import type { PackageItem } from './coding.ts';

const account = (id: string, name: string, group: string): PackageItem => ({
  kind: 'account',
  id,
  parentId: null,
  name,
  class: group,
});
const category = (id: string, name: string, options: readonly string[]): PackageItem[] => [
  { kind: 'category', id, parentId: null, name, class: null },
  ...options.map((option, index): PackageItem => ({
    kind: 'option',
    id: `${id}-${String(index + 1)}`,
    parentId: id,
    name: option,
    class: null,
  })),
];

export const practiceItems: readonly PackageItem[] = [
  { kind: 'bank', id: 'practice-current', parentId: null, name: 'Current account', class: 'bank' },
  { kind: 'bank', id: 'practice-grants', parentId: null, name: 'Grants account', class: 'bank' },
  account('200', 'Donations and legacies', 'revenue'),
  account('210', 'Gift Aid', 'revenue'),
  account('260', 'Money returned by grantees', 'revenue'),
  account('300', 'Grants to organisations', 'expense'),
  account('310', 'Grants to people', 'expense'),
  account('320', 'Programme costs', 'expense'),
  account('410', 'Payment processing fees', 'expense'),
  account('610', 'Loans and recoverable grants', 'asset'),
  account('840', 'Grants payable', 'liability'),
  ...category('programme', 'Programme', ['Communities', 'Young people', 'Research', 'Emergency']),
  ...category('fund', 'Fund', ['Unrestricted', 'Designated', 'Restricted', 'Endowment']),
];

export const practiceClient: AccountsClient = {
  organisation: () => Promise.resolve({ name: 'Practice accounts', currency: 'GBP' }),
  items: () => Promise.resolve(practiceItems),
  contactSide: (kind, settles) => (isJournalKind(kind) || settles ? null : 'payee'),
  contact: ({ id }) => Promise.resolve(`practice-${id ?? 'income'}`),
  // Each id follows from the record's number, so making one again changes nothing.
  find: () => Promise.resolve(new Map()),
  create: ({ number, arriveAs, settles }) =>
    Promise.resolve(
      `practice-${settles === null && arriveAs === 'draft' ? 'draft' : 'approved'}-${number}`,
    ),
  check: (records) =>
    Promise.resolve(
      new Map(
        records.map(({ kind, externalId, settles }) => {
          const throughBank =
            settles || ['payment', 'return', 'repayment', 'income', 'income_back'].includes(kind);
          return [
            externalId,
            {
              // The demo starts with one of these, so there is a difference to look at.
              status: externalId.startsWith('practice-voided-')
                ? 'voided'
                : throughBank
                  ? 'reconciled'
                  : externalId.startsWith('practice-draft-')
                    ? 'draft'
                    : 'approved',
              paidOn: null,
            },
          ] as const;
        }),
      ),
    ),
};
