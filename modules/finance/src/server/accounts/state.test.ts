// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { AccountsLinkSettings } from '../../contracts/index.ts';
import type { AccountsIncome } from '../context.ts';
import {
  LEAVES_OUT_CONDITIONAL,
  differencesIn,
  entriesOf,
  type Facts,
  type KeptRecord,
} from './state.ts';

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
    donations: '200',
    gift_aid: null,
    fees: '410',
  },
  donorsName: 'Donations',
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
      contingentMinor: 0,
      instalmentIds: [],
      repayments: [],
    },
  ],
  projects: [],
  funds: { funds: [], parts: new Map(), incomeFundId: null },
  payments: [],
  owed: [],
  receipts: [],
  income: null,
});

const kept = (turn: number, dated: string, amountMinor: number): KeptRecord => ({
  id: `record-${String(turn)}`,
  kind: 'award',
  sourceId: 'award',
  turn,
  partyId: 'payee',
  payerName: null,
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
  putRightTo: null,
  createdAt: new Date(`${dated}T09:00:00Z`),
  createdBy: 'member',
});

const offered = (liabilityMinor: number, ...records: KeptRecord[]) =>
  entriesOf(facts(liabilityMinor), settings, records, new Map()).map(
    ({ turn, dated, amountMinor, down }) => ({ turn, dated, amountMinor, down }),
  );

describe('money owed that was written off before it was sent (#1143)', () => {
  const owing = (status: string, received = 0) => {
    const one = {
      id: 'owed',
      reference: 'OWED-0001',
      payer_party_id: 'payer',
      kind_key: 'unspent',
      amount_minor: '50000',
      currency: 'GBP',
      agreed_on: AWARDED,
      due_on: TODAY,
      status,
      source_module: null,
      source_kind: null,
      source_id: null,
    };
    const receipt = {
      id: 'receipt',
      owed_id: 'owed',
      amount_minor: String(received),
      received_on: TODAY,
      status: 'recorded',
      linked_id: null,
    };
    return entriesOf(
      {
        ...facts(0),
        awards: [],
        owed: [one],
        receipts: received === 0 ? [] : [receipt],
      } as unknown as Facts,
      { ...settings, sends: ['owed'] },
      [],
      new Map([['unspent', 'Unspent grant']]),
    ).map(({ kind, amountMinor, detail }) => ({ kind, amountMinor, detail }));
  };

  it('is left out, and has its invoice marked where part of it came in', () => {
    expect(owing('open')).toEqual([
      { kind: 'owed', amountMinor: 50_000, detail: 'Unspent grant OWED-0001' },
    ]);
    expect(owing('written_off')).toEqual([]);
    expect(owing('written_off', 10_000)).toEqual(
      expect.arrayContaining([
        {
          kind: 'owed',
          amountMinor: 50_000,
          detail: 'Unspent grant OWED-0001, rest written off',
        },
        { kind: 'owed_receipt', amountMinor: 10_000, detail: 'Unspent grant OWED-0001' },
      ]),
    );
  });
});

describe('an award and the changes to it', () => {
  const change = kept(2, '2026-08-01', 200);

  it('is dated the day it was made, and a change the day it is sent', () => {
    expect(offered(1000)).toEqual([{ turn: 1, dated: AWARDED, amountMinor: 1000, down: false }]);
    expect(offered(1200, kept(1, AWARDED, 1000))).toEqual([
      { turn: 2, dated: TODAY, amountMinor: 200, down: false },
    ]);
    expect(offered(1200, kept(1, AWARDED, 1000), change)).toEqual([]);
  });

  it('says when a part that depends on a condition is left out of its figure', () => {
    const all = facts(637_500);
    const [award] = all.awards;
    if (award === undefined) throw new Error('No award.');
    const whole = entriesOf(all, settings, [], new Map());
    expect(whole.map(({ amountMinor, detail }) => ({ amountMinor, detail }))).toEqual([
      { amountMinor: 637_500, detail: 'Young Makers Fund' },
    ]);
    const conditional = { ...all, awards: [{ ...award, contingentMinor: 212_500 }] };
    expect(
      entriesOf(conditional, settings, [], new Map()).map(({ amountMinor, detail }) => ({
        amountMinor,
        detail,
      })),
    ).toEqual([
      {
        amountMinor: 637_500,
        detail: `Young Makers Fund. ${LEAVES_OUT_CONDITIONAL}`,
      },
    ]);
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

describe('income', () => {
  const sum = (change: Partial<AccountsIncome> = {}): AccountsIncome => ({
    id: 'payout-1',
    label: 'Synthetic payout',
    payer: 'Synthetic Payments',
    reference: 'po_1',
    arrivedOn: '2026-06-01',
    currency: 'GBP',
    netMinor: 900,
    path: '/fundraising/payouts/1',
    lines: [
      { kind: 'gift', amountMinor: 1000, out: false, fundId: null },
      { kind: 'fee', amountMinor: 100, out: true, fundId: null },
    ],
    ...change,
  });
  const told = (income: readonly AccountsIncome[] | null, ...records: KeptRecord[]) =>
    entriesOf(
      { ...facts(0), income },
      { ...settings, sends: ['income'], donorsName: 'Our donors' },
      records,
      new Map(),
    ).map(({ kind, amountMinor, payerName, partyId, detail }) => [
      kind,
      amountMinor,
      payerName,
      partyId,
      detail,
    ]);

  it('is money in, money out or a journal, by what reached the bank', () => {
    const back = [{ kind: 'refund', amountMinor: 50, out: true, fundId: null }] as const;
    const even = [
      { kind: 'gift', amountMinor: 80, out: false, fundId: null },
      { kind: 'refund', amountMinor: 80, out: true, fundId: null },
    ] as const;
    expect(
      told([
        sum(),
        sum({ id: 'b', netMinor: -50, payer: null, reference: null, lines: back }),
        sum({ id: 'c', netMinor: 0, lines: even }),
        sum({ id: 'd', netMinor: 0, lines: [] }),
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['income', 900, 'Synthetic Payments', null, 'Synthetic payout po_1'],
        ['income_back', 50, 'Our donors', null, 'Synthetic payout'],
        ['income_even', 80, 'Synthetic Payments', null, 'Synthetic payout po_1'],
      ]),
    );
  });

  it('is offered once, from the day the link starts, and not with Fundraising off', () => {
    const before = sum({ arrivedOn: '2026-03-31' });
    const was = { ...kept(1, '2026-06-01', 900), kind: 'income', sourceId: 'payout-1' } as const;
    expect(told([before])).toEqual([]);
    expect(told([sum()], was)).toEqual([]);
    expect(told(null)).toEqual([]);
  });

  it('is watched after it was sent, through every change to it', () => {
    const sent: KeptRecord = {
      ...kept(1, '2026-06-01', 900),
      kind: 'income',
      sourceId: 'payout-1',
      lines: [
        { account: '200', bank: false, amountMinor: 900, name: null, about: '', options: [] },
      ],
    };
    const now = (
      change: Partial<AccountsIncome>,
      record: KeptRecord = sent,
      goesTo = (fundId: string | null) => fundId ?? '',
    ) => {
      const { differenceOf, sumsNow } = differencesIn(
        { ...facts(0), income: [sum(change)] },
        [record],
        false,
        goesTo,
      );
      return { difference: differenceOf(record), to: sumsNow(record) };
    };
    const gift = (amountMinor: number) => ({
      netMinor: amountMinor,
      lines: [{ kind: 'gift', amountMinor, out: false, fundId: null }] as const,
    });
    expect(now({}).difference).toBeNull();
    expect(now({ currency: 'USD' }).difference).toBe('changed_here');
    expect(now({ arrivedOn: '2026-06-02' }).difference).toBe('changed_here');

    const { difference, to } = now(gift(1_200));
    expect(difference).toBe('changed_here');
    const right: KeptRecord = { ...sent, putRightFor: 'changed_here', putRightTo: to };
    expect(now(gift(1_200), right).difference).toBeNull();
    expect(now(gift(2_000), right).difference).toBe('changed_here');
    // The accounts hold what it was put right to, so what was sent is wrong now.
    expect(now({}, right).difference).toBe('back_here');
    // With Fundraising switched off nothing says what it is now, so there is nothing to undo.
    const off = differencesIn({ ...facts(0), income: null }, [right], false, (id) => id ?? '');
    expect(off.differenceOf(right)).toBeNull();
    expect(now(gift(2_000), { ...right, putRightTo: now(gift(2_000)).to }).difference).toBeNull();

    // Another fund is no change to the accounts where both go to the same place there.
    const moved = {
      netMinor: 900,
      lines: [{ kind: 'gift', amountMinor: 900, out: false, fundId: 'hall' }] as const,
    };
    expect(now(moved).difference).toBe('changed_here');
    expect(now(moved, sent, () => 'one account').difference).toBeNull();
  });
});
