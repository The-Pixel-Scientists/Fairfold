// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it } from 'vitest';

import type { CodedLine, CodedOption } from '../../contracts/accounts-kept.ts';
import { intacctApp, IntacctStandIn } from './intacct-stand-in.ts';
import { intacctClient } from './intacct.ts';
import type { AccountsClient, OutgoingRecord } from './package.ts';

let sage: IntacctStandIn;
let client: AccountsClient;

const credentials = { ...intacctApp, testCompany: false };

beforeEach(() => {
  sage = new IntacctStandIn();
  client = intacctClient({ credentials, fetch: sage.fetch });
});

const line = (change: Partial<CodedLine> = {}): CodedLine => ({
  account: '6000',
  name: 'Grants awarded',
  bank: false,
  amountMinor: 125_050,
  about: 'Young Makers Fund',
  options: [],
  ...change,
});
const fromBank = line({ account: '1000', bank: true, amountMinor: -125_050 });
const option = (categoryId: string, id: string): CodedOption => ({
  categoryId,
  category: categoryId,
  id,
  name: id,
  code: null,
});

const record = (change: Partial<OutgoingRecord> = {}): OutgoingRecord => ({
  id: '00000000-0000-4000-9000-000000000001',
  attempt: 0,
  kind: 'payment',
  number: 'FF-ABCDEF0001',
  dated: '2026-11-03',
  dueOn: null,
  amountMinor: 125_050,
  currency: 'GBP',
  down: false,
  detail: 'Young Makers Fund',
  partyName: 'Riverside Community Trust',
  contactId: null,
  lines: [line(), fromBank],
  settles: null,
  arriveAs: 'draft',
  journalId: 'GJ',
  ...change,
});

describe('signing in', () => {
  it('goes by the company it signs in to, and leaves the currency to what was entered', async () => {
    expect(await client.organisation()).toEqual({ name: 'Synthetic-Giving', currency: null });
    expect(sage.calls).toEqual([]);
  });

  it('signs in again when a token runs out part way through', async () => {
    await client.organisation();
    sage.expire();
    expect(await client.create(record())).toBe('500');
    expect(sage.calls).toHaveLength(2);
  });

  it.each([{ secret: 'not-it' }, { signInAs: 'someone@Elsewhere' }])(
    'stops on %o, which Intacct does not accept',
    async (change) => {
      const wrong = intacctClient({
        credentials: { ...credentials, ...change },
        fetch: sage.fetch,
      });
      await expect(wrong.organisation()).rejects.toMatchObject({
        problem: 'signed_out',
        then: 'stops',
      });
    },
  );
});

describe('what Intacct answers when it cannot', () => {
  it.each([
    [403, 'not_allowed', 'stops'],
    [503, 'package_failed', 'later'],
  ])('reads %i', async (status, problem, then) => {
    sage.next.push(() => new Response('{}', { status }));
    await expect(client.create(record())).rejects.toMatchObject({ problem, then });
  });

  it('waits as long as whichever limit was met asks', async () => {
    const headers = { 'x-ia-minute-rate-limit-retry-after': '37' };
    sage.next.push(() => new Response('{}', { status: 429, headers }));
    await expect(client.create(record())).rejects.toMatchObject({
      problem: 'busy',
      then: 'later',
      waitSeconds: 37,
    });
  });

  it("keeps Intacct's own words for an entry it refuses", async () => {
    await expect(
      client.create(record({ lines: [line({ account: '2000' }), fromBank] })),
    ).rejects.toMatchObject({
      problem: 'refused',
      then: 'refused',
      detail: 'Account 2000 is not valid.',
    });
  });
});

describe('what an entry can be coded to', () => {
  it('lists the accounts and journals that take an entry, with the banks apart', async () => {
    const items = await client.items();
    const of = (kind: string) =>
      items.filter((item) => item.kind === kind).map(({ id, class: group }) => [id, group]);
    expect(of('account')).toEqual([
      ['1200', 'asset'],
      ['2100', 'liability'],
      ['4300', 'revenue'],
      ['6000', 'expense'],
    ]);
    expect(of('bank')).toEqual([['1000', 'bank']]);
    expect(of('journal')).toEqual([['GJ', null]]);
  });

  it('offers any asset as the bank where it may not read the bank accounts', async () => {
    sage.hidden.add('cash-management/checking-account');
    const items = await client.items();
    expect(items.filter(({ kind }) => kind === 'bank').map(({ id }) => id)).toEqual([
      '1000',
      '1200',
    ]);
  });

  it('lists the dimensions the ledger uses, under the names the company gives them', async () => {
    const items = await client.items();
    expect(
      items.filter(({ kind }) => kind === 'category').map(({ id, name }) => [id, name]),
    ).toEqual([
      ['department', 'Programme'],
      ['location', 'Location'],
      ['nsp--fund', 'Fund'],
    ]);
    expect(items.filter(({ parentId }) => parentId === 'department')).toMatchObject([
      { id: 'department-11', name: 'Communities', code: 'DEP 1' },
      { id: 'department-12', name: 'Young people', code: 'DEP 2' },
    ]);
    // Two dimensions may use one key, so each option's id has its own dimension's in it.
    const ids = items.filter(({ kind }) => kind === 'option').map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('reads every page of an answer', async () => {
    sage.page = 2;
    const items = await client.items();
    expect(items.filter(({ kind }) => kind === 'account')).toHaveLength(4);
  });
});

describe('sending', () => {
  it('sends a payment as an entry that balances, in the journal chosen', async () => {
    const lines = [
      line({
        options: [option('department', 'department-12'), option('nsp--fund', 'nsp--fund-7')],
      }),
      fromBank,
    ];
    const key = await client.create(record({ lines }));
    expect(sage.get(key)).toMatchObject({
      glJournal: { id: 'GJ' },
      postingDate: '2026-11-03',
      referenceNumber: 'FF-ABCDEF0001',
      description: 'FF-ABCDEF0001 Young Makers Fund Riverside Community Trust',
      state: 'draft',
      lines: [
        {
          txnType: 'debit',
          txnAmount: '1250.50',
          glAccount: { id: '6000' },
          dimensions: { department: { key: '12' }, 'nsp::fund': { key: '7' } },
        },
        { txnType: 'credit', txnAmount: '1250.50', glAccount: { id: '1000' }, dimensions: {} },
      ],
    });
  });

  it('posts at once where the link says so', async () => {
    const key = await client.create(record({ arriveAs: 'approved' }));
    expect(sage.get(key)).toMatchObject({ state: 'posted' });
  });

  it('sends nothing until a journal is chosen', async () => {
    await expect(client.create(record({ journalId: null }))).rejects.toMatchObject({
      problem: 'no_journal',
      then: 'refused',
    });
  });

  it('names nobody but in its words', () => {
    expect(client.contactSide('payment', false)).toBeNull();
    expect(client.contactSide('owed', false)).toBeNull();
  });

  it('makes nothing twice, and sends again what was put right', async () => {
    const key = await client.create(record());
    expect(await client.create(record())).toBe(key);
    expect(sage.entries).toHaveLength(1);
    expect(await client.create(record({ attempt: 1 }))).not.toBe(key);
  });

  it('finds what it holds already by number, but not what was reversed', async () => {
    const key = await client.create(record());
    const asked = ['FF-ABCDEF0001', 'FF-ABCDEF0009'].map((number) => ({
      kind: 'payment' as const,
      number,
      dated: '2026-11-03',
      settles: null,
    }));
    expect(await client.find(asked)).toEqual(new Map([['FF-ABCDEF0001', key]]));
    Object.assign(sage.get(key) ?? {}, { state: 'reversed' });
    expect(await client.find(asked)).toEqual(new Map());
  });
});

describe('reading where an entry stands', () => {
  it.each([
    ['draft', 'draft'],
    ['partiallyApproved', 'awaiting_approval'],
    ['posted', 'approved'],
    ['reversed', 'voided'],
  ])('reads %s as %s', async (state, expected) => {
    const key = await client.create(record());
    Object.assign(sage.get(key) ?? {}, { state });
    const standings = await client.check([
      { kind: 'payment', externalId: key, settles: false },
      { kind: 'payment', externalId: '999', settles: false },
    ]);
    expect(standings.get(key)).toEqual({ status: expected, paidOn: null });
    expect(standings.get('999')?.status).toBe('missing');
  });
});
