// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { AccountsLinkSettings } from '../../contracts/index.ts';
import { codeEntry, readableLines, type Entry, type Mapping, type Setup } from './coding.ts';
import { practiceItems } from './practice.ts';

const settings: AccountsLinkSettings = {
  startOn: '2026-04-01',
  sends: ['awards', 'payments'],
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
  programmeCategoryId: 'programme',
  fundCategoryId: 'fund',
  journalId: null,
};

const mappings: Record<string, Mapping> = {
  'programme youth': { accountCode: '310', incomeAccountCode: null, optionId: 'programme-2' },
  'fund restricted': { accountCode: null, incomeAccountCode: null, optionId: 'fund-3' },
  'fund own-account': { accountCode: '320', incomeAccountCode: '260', optionId: 'fund-1' },
  'owed_kind recoverable': { accountCode: '610', incomeAccountCode: null, optionId: null },
};

const setup = (change: Partial<AccountsLinkSettings> = {}): Setup => ({
  settings: { ...settings, ...change },
  currency: 'GBP',
  journals: false,
  oneCurrency: false,
  picksJournal: false,
  incomeFundId: null,
  items: practiceItems,
  mappingOf: (subject, key) => mappings[`${subject} ${key}`],
});

const entry = (change: Partial<Entry> = {}): Entry => ({
  kind: 'award',
  sourceId: 'source',
  turn: 1,
  partyId: 'party',
  payerName: null,
  dated: '2026-05-01',
  dueOn: null,
  amountMinor: 1001,
  currency: 'GBP',
  down: false,
  detail: 'Young Makers Fund',
  path: null,
  programmeId: 'youth',
  funds: [
    { fundId: 'restricted', amountMinor: 1 },
    { fundId: 'own-account', amountMinor: 1 },
  ],
  to: 'cost',
  settles: null,
  ...change,
});

const amounts = (one: Entry, change?: Partial<AccountsLinkSettings>) =>
  codeEntry(one, setup(change)).lines.map(({ account, amountMinor }) => [account, amountMinor]);

describe('coding an award', () => {
  it('splits its cost by fund to the penny, and balances it with what is owed', () => {
    const coded = codeEntry(entry(), setup());
    expect(coded).toMatchObject({ holds: [], uncoded: false });
    expect(amounts(entry())).toEqual([
      ['310', 501],
      ['320', 500],
      ['840', -1001],
    ]);
    expect(coded.lines[0]?.options.map((option) => option.name)).toEqual([
      'Young people',
      'Restricted',
    ]);
  });

  it('turns every line round when the award goes down', () => {
    expect(amounts(entry({ down: true }))).toEqual([
      ['310', -501],
      ['320', -500],
      ['840', 1001],
    ]);
  });

  it('is held in a currency the accounts are not kept in', () => {
    expect(codeEntry(entry({ currency: 'EUR' }), setup()).holds).toEqual(['other_currency']);
  });
});

describe('coding a payment', () => {
  it('comes off what is owed where awards are sent, and is not a cost again', () => {
    expect(amounts(entry({ kind: 'payment', to: 'payable', funds: [] }))).toEqual([
      ['840', 1001],
      ['practice-current', 1001],
    ]);
  });

  it('is the bank line alone against a bill', () => {
    expect(amounts(entry({ kind: 'payment', settles: { recordId: 'a-bill' } }))).toEqual([
      ['practice-current', 1001],
    ]);
    expect(codeEntry(entry({ kind: 'payment', settles: 'bill_first' }), setup()).holds).toEqual([
      'bill_first',
    ]);
  });

  it('says what is missing before it can go', () => {
    const none = {
      grants: null,
      work: null,
      payable: null,
      bank: null,
      returned: null,
      receivable: null,
      donations: null,
      gift_aid: null,
      fees: null,
    };
    const bare = entry({ kind: 'payment', programmeId: null, funds: [] });
    expect(codeEntry(bare, setup({ accounts: none })).holds).toEqual(['no_account', 'no_bank']);
    expect(codeEntry({ ...bare, to: 'payable' }, setup({ accounts: none })).holds).toEqual([
      'no_payable',
      'no_bank',
    ]);
  });

  it('puts work of their own to its fund’s account, or the one for that work', () => {
    const own = entry({ kind: 'payment', programmeId: null, to: 'work' });
    expect(amounts(own)).toEqual([
      ['320', 501],
      ['320', 500],
      ['practice-current', 1001],
    ]);
    const { accounts } = settings;
    expect(amounts({ ...own, funds: [] }, { accounts: { ...accounts, work: '310' } })[0]).toEqual([
      '310',
      1001,
    ]);
    expect(
      codeEntry({ ...own, funds: [] }, setup({ accounts: { ...accounts, work: null } })).holds,
    ).toEqual(['no_account']);
  });

  it('may go with no category, and says so', () => {
    const coded = codeEntry(entry({ kind: 'payment', programmeId: 'unmapped' }), setup());
    expect(coded).toMatchObject({ holds: [], uncoded: true });
    expect(
      codeEntry(
        entry({ kind: 'payment', programmeId: 'unmapped' }),
        setup({ programmeCategoryId: null }),
      ).uncoded,
    ).toBe(false);
  });
});

describe('coding money that comes back', () => {
  it('comes off the cost of the grant, or goes to an account of its own', () => {
    const back = entry({ kind: 'repayment', to: 'returned', funds: [] });
    expect(amounts(back)[0]).toEqual(['310', 1001]);
    expect(amounts(back, { accounts: { ...settings.accounts, returned: '260' } })[0]).toEqual([
      '260',
      1001,
    ]);
  });

  it('goes to the account for its kind of money owed', () => {
    const owed = entry({ kind: 'owed', to: { owedKind: 'recoverable' }, funds: [] });
    expect(amounts(owed)).toEqual([['610', 1001]]);
  });
});

it('holds a bill in another currency where the package takes only its own', () => {
  const bill = entry({ kind: 'bill', currency: 'EUR' });
  expect(codeEntry(bill, setup()).holds).toEqual([]);
  expect(codeEntry(bill, { ...setup(), oneCurrency: true }).holds).toEqual(['other_currency']);
});

it('names each account as the package does', () => {
  expect(readableLines(codeEntry(entry(), setup()).lines, practiceItems)[2]).toMatchObject({
    account: '840',
    accountName: 'Grants payable',
    bank: false,
  });
});

const part = (
  kind: 'gift' | 'gift_aid' | 'refund' | 'dispute' | 'fee' | 'other',
  amountMinor: number,
  fundId: string | null = 'restricted',
) => ({ kind, amountMinor, out: ['refund', 'dispute', 'fee'].includes(kind), fundId });

/** A payout: £100 of gifts to two funds, less a £10 refund and £1.50 of fees. */
const payout = (change: Partial<Entry> = {}) =>
  entry({
    kind: 'income',
    partyId: null,
    payerName: 'Synthetic Payments',
    amountMinor: 8_850,
    detail: 'Payout 14',
    programmeId: null,
    funds: [],
    to: {
      income: [
        part('gift', 6_000),
        part('gift', 1_000),
        part('gift', 3_000, 'own-account'),
        part('refund', 1_000),
        part('fee', 150, null),
      ],
    },
    ...change,
  });

describe('coding income', () => {
  it('adds up each part by fund, takes off what was kept back, and comes to what reached the bank', () => {
    const { lines, holds } = codeEntry(payout(), setup());
    expect(holds).toEqual([]);
    expect(lines.map((line) => [line.account, line.bank, line.amountMinor, line.about])).toEqual([
      ['200', false, 7_000, 'Gifts, Payout 14'],
      ['260', false, 3_000, 'Gifts, Payout 14'],
      ['200', false, -1_000, 'Refunds, Payout 14'],
      ['410', false, -150, 'Payment fees, Payout 14'],
      ['practice-current', true, 8_850, 'Payout 14'],
    ]);
    expect(lines[0]?.options.map(({ name }) => name)).toEqual(['Restricted']);
  });

  it('is the other way round where money left the bank', () => {
    const income = [part('gift', 500), part('refund', 2_000), part('fee', 20, null)];
    const back = payout({ kind: 'income_back', amountMinor: 1_520, to: { income } });
    expect(amounts(back)).toEqual([
      ['200', -500],
      ['200', 2_000],
      ['410', 20],
      ['practice-current', 1_520],
    ]);
  });

  it('is a journal that balances where nothing reached the bank', () => {
    const income = [part('gift', 2_000), part('refund', 1_980), part('fee', 20, null)];
    const even = payout({ kind: 'income_even', amountMinor: 2_000, to: { income } });
    const { lines, holds } = codeEntry(even, setup());
    expect(lines.map((line) => line.amountMinor)).toEqual([-2_000, 1_980, 20]);
    expect(lines.some((line) => line.bank)).toBe(false);
    expect(holds).toEqual([]);
    expect(codeEntry({ ...even, currency: 'EUR' }, setup()).holds).toEqual(['other_currency']);
  });

  it('puts Gift Aid with donations where it has no account of its own, or its fund’s where that has', () => {
    const income = [part('gift_aid', 1_000), part('gift_aid', 500, 'own-account')];
    const claim = payout({ amountMinor: 1_500, to: { income } });
    const accounts = { ...settings.accounts, gift_aid: '210' };
    expect(amounts(claim).slice(0, 2)).toEqual([
      ['200', 1_000],
      ['260', 500],
    ]);
    expect(amounts(claim, { accounts }).slice(0, 2)).toEqual([
      ['210', 1_000],
      ['260', 500],
    ]);
  });

  it('is held for the accounts it has none of, and says where a fund has no category', () => {
    const accounts = { ...settings.accounts, donations: null, fees: null, bank: null };
    expect(codeEntry(payout(), setup({ accounts })).holds).toEqual([
      'no_donations',
      'no_fees',
      'no_bank',
    ]);
    const income = [part('gift', 1_000, 'a-fund-with-no-option')];
    expect(codeEntry(payout({ to: { income } }), setup()).uncoded).toBe(true);
    const none = payout({ to: { income: [part('gift', 1, null)] } });
    expect(codeEntry(none, setup()).uncoded).toBe(false);
  });

  it('puts income nobody chose a fund for with the fund that is for it, and remembers it had none', () => {
    const none = payout({ to: { income: [part('gift', 8_850, null)] } });
    const [line] = codeEntry(none, { ...setup(), incomeFundId: 'own-account' }).lines;
    expect(line).toMatchObject({ account: '260', fundId: null });
    expect(line?.options.map(({ name }) => name)).toEqual(['Unrestricted']);
  });
});

describe('coding for a file of journals', () => {
  const journal = (one: Entry, change: Partial<Setup> = {}) =>
    codeEntry(one, {
      ...setup({ accounts: { ...settings.accounts, receivable: '610' } }),
      journals: true,
      oneCurrency: true,
      ...change,
    });
  const sides = (one: Entry) => journal(one).lines.map((line) => [line.account, line.amountMinor]);
  const none = { programmeId: null, funds: [] };

  it('gives every kind of record two sides that come to the same', () => {
    expect(sides(entry())).toEqual([
      ['310', 501],
      ['320', 500],
      ['840', -1001],
    ]);
    expect(sides(entry({ kind: 'payment', to: 'payable', ...none }))).toEqual([
      ['840', 1001],
      ['practice-current', -1001],
    ]);
    expect(sides(entry({ kind: 'return', to: 'payable', ...none }))).toEqual([
      ['practice-current', 1001],
      ['840', -1001],
    ]);
    expect(sides(entry({ kind: 'repayment', to: 'returned', ...none }))).toEqual([
      ['practice-current', 1001],
      ['300', -1001],
    ]);
    expect(sides(entry({ kind: 'owed', to: { owedKind: 'unspent' }, ...none }))).toEqual([
      ['610', 1001],
      ['300', -1001],
    ]);
    expect(sides(entry({ kind: 'owed_receipt', to: { owedKind: 'unspent' }, ...none }))).toEqual([
      ['practice-current', 1001],
      ['610', -1001],
    ]);
    expect(sides(payout())).toEqual([
      ['practice-current', 8_850],
      ['200', -7_000],
      ['260', -3_000],
      ['200', 1_000],
      ['410', 150],
    ]);
    const income = [part('gift', 500), part('refund', 2_000)];
    expect(sides(payout({ kind: 'income_back', amountMinor: 1_500, to: { income } }))).toEqual([
      ['200', -500],
      ['200', 2_000],
      ['practice-current', -1_500],
    ]);
  });

  it('keeps the name each account has now', () => {
    expect(journal(entry()).lines.map((line) => line.name)).toEqual([
      'Grants to people',
      'Programme costs',
      'Grants payable',
    ]);
  });

  it('is held without an account for what is owed, with a code that has gone, or in another currency', () => {
    const owed = entry({ kind: 'owed', to: { owedKind: 'unspent' }, ...none });
    expect(codeEntry(owed, { ...setup(), journals: true }).holds).toEqual(['no_receivable']);
    expect(journal(entry(), { items: [] }).holds).toEqual(['gone_account']);
    expect(journal(entry({ kind: 'payment', currency: 'EUR' })).holds).toEqual(['other_currency']);
  });

  it('is held until a journal is chosen, where the package asks which', () => {
    const picksJournal = { picksJournal: true };
    expect(journal(entry(), picksJournal).holds).toEqual(['no_journal']);
    const chosen = { ...setup().settings, journalId: 'GJ' };
    expect(journal(entry(), { ...picksJournal, settings: chosen }).holds).toEqual([]);
  });

  it('needs no other account for money received than the one it is owed on', () => {
    const received = entry({ kind: 'owed_receipt', to: { owedKind: 'unspent' }, ...none });
    const accounts = { ...settings.accounts, grants: null, receivable: '610' };
    expect(codeEntry(received, { ...setup({ accounts }), journals: true })).toMatchObject({
      holds: [],
      uncoded: false,
    });
  });
});
