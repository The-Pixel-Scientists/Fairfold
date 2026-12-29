// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { AccountsLinkSettings } from '../../contracts/index.ts';
import { entriesOf, type Facts, type KeptRecord } from './state.ts';

const settings: AccountsLinkSettings = {
  startOn: '2026-04-01',
  sends: ['awards'],
  paymentsAs: 'spend',
  arriveAs: 'draft',
  accounts: {
    grants: '300',
    work: '320',
    payable: '840',
    bank: 'practice-current',
    returned: null,
    receivable: null,
  },
  programmeCategoryId: null,
  fundCategoryId: null,
  journalId: null,
};

const AWARDED = '2026-05-01';
const TODAY = '2026-12-24';

const facts = (liabilityMinor: number): Facts => ({
  today: TODAY,
  awards: [
    {
      id: 'award',
      payeeId: 'payee',
      awardedOn: AWARDED,
      programme: { id: 'youth', title: 'Young Makers Fund' },
      currency: 'GBP',
      liabilityMinor,
      instalmentIds: [],
      repayments: [],
    },
  ],
  projects: [],
  funds: { funds: [], parts: new Map() },
  payments: [],
  owed: [],
  receipts: [],
});

const kept = (turn: number, dated: string, amountMinor: number): KeptRecord => ({
  id: `record-${String(turn)}`,
  kind: 'award',
  sourceId: 'award',
  turn,
  partyId: 'payee',
  number: `FF-${String(turn)}`,
  dated,
  dueOn: null,
  amountMinor,
  currency: 'GBP',
  down: false,
  detail: 'Young Makers Fund',
  path: null,
  lines: [],
  settlesId: null,
  status: 'sent',
  reason: '',
  problem: null,
  problemDetail: null,
  attempts: 0,
  externalId: null,
  ledgerStatus: null,
  ledgerPaidOn: null,
  sentAt: null,
  checkedAt: null,
  fileId: null,
  putRightAt: null,
  putRightFor: null,
  createdAt: new Date(`${dated}T09:00:00Z`),
  createdBy: 'member',
});

const offered = (liabilityMinor: number, ...records: KeptRecord[]) =>
  entriesOf(facts(liabilityMinor), settings, records, new Map()).map(
    ({ turn, dated, amountMinor, down }) => ({ turn, dated, amountMinor, down }),
  );

describe('an award and the changes to it', () => {
  const change = kept(2, '2026-08-01', 200);

  it('is dated the day it was made, and a change the day it is sent', () => {
    expect(offered(1000)).toEqual([{ turn: 1, dated: AWARDED, amountMinor: 1000, down: false }]);
    expect(offered(1200, kept(1, AWARDED, 1000))).toEqual([
      { turn: 2, dated: TODAY, amountMinor: 200, down: false },
    ]);
    expect(offered(1200, kept(1, AWARDED, 1000), change)).toEqual([]);
  });

  it('takes its own place again where it was taken back and a change to it stands', () => {
    expect(offered(1200, change)).toEqual([
      { turn: 1, dated: AWARDED, amountMinor: 1000, down: false },
    ]);
  });

  it('dates the changes after that the day they are sent', () => {
    expect(offered(900, change, kept(1, AWARDED, 1000))).toEqual([
      { turn: 3, dated: TODAY, amountMinor: 300, down: true },
    ]);
  });
});
