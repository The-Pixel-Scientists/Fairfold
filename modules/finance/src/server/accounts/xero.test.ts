// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it } from 'vitest';

import type { CodedLine } from '../../contracts/accounts-kept.ts';
import type { AccountsClient, OutgoingRecord } from './package.ts';
import { standInApp, standInBank, standInCategories, XeroStandIn } from './xero-stand-in.ts';
import { xeroClient, xeroDay, xeroLink } from './xero.ts';

let xero: XeroStandIn;
let client: AccountsClient;

beforeEach(() => {
  xero = new XeroStandIn();
  client = xeroClient({ credentials: standInApp, fetch: xero.fetch });
});

const line = (change: Partial<CodedLine> = {}): CodedLine => ({
  account: '300',
  name: null,
  bank: false,
  amountMinor: 125_050,
  about: 'Young Makers Fund',
  options: [],
  ...change,
});
const bank = line({ account: standInBank, bank: true });

const record = (change: Partial<OutgoingRecord> = {}): OutgoingRecord => ({
  id: 'record-1',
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
  contactId: 'contact-1',
  lines: [line(), bank],
  settles: null,
  arriveAs: 'draft',
  journalId: null,
  ...change,
});

const status =
  (code: number, headers: Record<string, string> = {}) =>
  () =>
    new Response('{}', { status: code, headers });

describe('signing in', () => {
  it('asks once, and uses the token for every call after', async () => {
    expect(await client.organisation()).toEqual({ name: 'Synthetic Giving', currency: 'GBP' });
    await client.items();
    expect(xero.calls).toEqual(['GET Organisation', 'GET Accounts', 'GET TrackingCategories']);
  });

  it('signs in again when a token runs out part way through', async () => {
    await client.organisation();
    xero.expire();
    expect(await client.organisation()).toMatchObject({ name: 'Synthetic Giving' });
    expect(xero.calls).toHaveLength(3);
  });

  it('stops on credentials Xero does not accept', async () => {
    const wrong = xeroClient({
      credentials: { ...standInApp, secret: 'not-it' },
      fetch: xero.fetch,
    });
    await expect(wrong.organisation()).rejects.toMatchObject({
      problem: 'signed_out',
      then: 'stops',
    });
  });
});

describe('what Xero answers when it cannot', () => {
  it.each([
    ['a permission the app does not have', 403, 'not_allowed', 'stops'],
    ['a fault of its own', 503, 'package_failed', 'later'],
  ])('reads %s', async (_what, code, problem, then) => {
    xero.next.push(status(code));
    await expect(client.organisation()).rejects.toMatchObject({ problem, then });
  });

  it('waits as long as it is asked to', async () => {
    xero.next.push(status(429, { 'retry-after': '37' }));
    await expect(client.organisation()).rejects.toMatchObject({
      problem: 'busy',
      then: 'later',
      waitSeconds: 37,
    });
  });

  it('says it could not be reached, and nothing of why', async () => {
    const cut = xeroClient({
      credentials: standInApp,
      fetch: () => Promise.reject(new TypeError('getaddrinfo ENOTFOUND identity.xero.com')),
    });
    await expect(cut.organisation()).rejects.toMatchObject({
      problem: 'unreachable',
      then: 'later',
      detail: null,
    });
  });

  it("keeps Xero's own words for a record it refuses", async () => {
    await expect(
      client.create(record({ lines: [line({ account: '999' }), bank] })),
    ).rejects.toMatchObject({
      problem: 'refused',
      then: 'refused',
      detail: "Account code '999' is not a valid code for this document.",
    });
  });
});

describe('the accounts and categories', () => {
  it('lists what a line can go to, and leaves out what Xero posts to itself', async () => {
    const items = await client.items();
    expect(items.filter((item) => item.kind === 'account').map((item) => item.id)).toEqual([
      '300',
      '310',
      '320',
      '840',
      '200',
      '410',
      '260',
    ]);
    expect(items.filter((item) => item.kind === 'bank')).toEqual([
      { kind: 'bank', id: standInBank, parentId: null, name: 'Current account', class: 'bank' },
    ]);
    expect(items.filter((item) => item.kind === 'option').map((item) => item.name)).toEqual([
      'Restricted',
      'Unrestricted',
    ]);
  });
});

describe('a payee', () => {
  const party = { id: 'party-1', name: 'Riverside "Community" Trust', side: 'payee' } as const;

  it('is made once, and found by our id after that', async () => {
    const id = await client.contact(party);
    expect(await client.contact({ ...party, name: 'A new name' })).toBe(id);
    expect(xero.kept.Contacts).toHaveLength(1);
  });

  it('is the contact already there under its name', async () => {
    xero.kept.Contacts.push({ ContactID: 'theirs', Name: party.name });
    expect(await client.contact(party)).toBe('theirs');
  });

  it('is found or made by name alone where income is from it', async () => {
    const id = await client.contact({ id: null, side: 'payee', name: 'Our donors' });
    expect(await client.contact({ id: null, side: 'payee', name: 'Our donors' })).toBe(id);
    expect(xero.kept.Contacts).toEqual([
      { ContactID: id, Name: 'Our donors', Status: 'AUTHORISED' },
    ]);
  });
});

describe('sending', () => {
  const fund = {
    categoryId: standInCategories.fund,
    category: 'Fund',
    id: standInCategories.restricted,
    name: 'Restricted',
    code: null,
  };

  it('sends a payment as money spent, from the bank account, with no tax', async () => {
    const id = await client.create(
      record({
        lines: [line({ options: [fund] }), bank],
      }),
    );
    expect(xero.get('BankTransactions', id)).toMatchObject({
      Type: 'SPEND',
      Contact: { ContactID: 'contact-1' },
      BankAccount: { AccountID: standInBank },
      Date: '2026-11-03',
      Reference: 'FF-ABCDEF0001',
      LineAmountTypes: 'NoTax',
      CurrencyCode: 'GBP',
      LineItems: [
        {
          UnitAmount: 1250.5,
          AccountCode: '300',
          Tracking: [
            {
              TrackingCategoryID: standInCategories.fund,
              Name: 'Fund',
              TrackingOptionID: standInCategories.restricted,
              Option: 'Restricted',
            },
          ],
        },
      ],
    });
  });

  it.each([
    ['payment', 'BankTransactions', 'LineItems'],
    ['bill', 'Invoices', 'LineItems'],
    ['award', 'ManualJournals', 'JournalLines'],
  ] as const)(
    'sends a %s with its option after that was renamed',
    async (kind, resource, lines) => {
      Object.assign(xero.options[0] ?? {}, { Name: 'Restricted funds' });
      const other = kind === 'award' ? line({ account: '840', amountMinor: -125_050 }) : bank;
      const id = await client.create(record({ kind, lines: [line({ options: [fund] }), other] }));
      const [first] = xero.get(resource, id)?.[lines] as Record<string, unknown>[];
      expect(first?.['Tracking']).toMatchObject([
        { TrackingOptionID: standInCategories.restricted, Option: 'Restricted funds' },
      ]);
    },
  );

  it('does not send a record whose option is gone, since Xero would leave it out', async () => {
    Object.assign(xero.options[0] ?? {}, { Status: 'ARCHIVED' });
    await expect(
      client.create(record({ lines: [line({ options: [fund] }), bank] })),
    ).rejects.toMatchObject({
      problem: 'refused',
      then: 'refused',
      detail: expect.stringContaining('Xero no longer has Restricted in Fund') as string,
    });
    expect(xero.kept.BankTransactions).toEqual([]);
  });

  it('sends an award as a journal that balances', async () => {
    const id = await client.create(
      record({
        kind: 'award',
        lines: [
          line({ amountMinor: 100_000 }),
          line({ account: '310', amountMinor: 25_050 }),
          line({ account: '840', amountMinor: -125_050 }),
        ],
      }),
    );
    expect(xero.get('ManualJournals', id)).toMatchObject({
      Narration: 'FF-ABCDEF0001 Young Makers Fund Riverside Community Trust',
      Status: 'DRAFT',
      JournalLines: [
        { LineAmount: 1000, AccountCode: '300' },
        { LineAmount: 250.5, AccountCode: '310' },
        { LineAmount: -1250.5, AccountCode: '840' },
      ],
    });
  });

  it('sends a bill and then a payment against it, once someone has approved it there', async () => {
    const bill = await client.create(
      record({ kind: 'bill', dueOn: '2026-12-01', lines: [line()] }),
    );
    expect(xero.get('Invoices', bill)).toMatchObject({
      Type: 'ACCPAY',
      InvoiceNumber: 'FF-ABCDEF0001',
      DueDate: '2026-12-01',
      Status: 'DRAFT',
    });
    const payment = record({
      id: 'record-2',
      number: 'FF-ABCDEF0002',
      settles: bill,
      lines: [bank],
    });
    await expect(client.create(payment)).rejects.toMatchObject({ problem: 'waits_for_approval' });
    Object.assign(xero.get('Invoices', bill) ?? {}, { Status: 'AUTHORISED' });
    const paid = await client.create(payment);
    expect(xero.get('Payments', paid)).toMatchObject({
      Invoice: { InvoiceID: bill },
      Account: { AccountID: standInBank },
      Amount: 1250.5,
      Reference: 'FF-ABCDEF0002',
    });
    expect(
      await client.check([
        { kind: 'bill', externalId: bill, settles: false },
        { kind: 'payment', externalId: paid, settles: true },
        { kind: 'payment', externalId: 'not-there', settles: false },
      ]),
    ).toEqual(
      new Map([
        [bill, { status: 'paid', paidOn: '2026-11-03' }],
        [paid, { status: 'approved', paidOn: null }],
        ['not-there', { status: 'missing', paidOn: null }],
      ]),
    );
    await expect(
      client.create(record({ id: 'record-3', settles: 'gone', lines: [bank] })),
    ).rejects.toMatchObject({ problem: 'settled_gone' });
  });

  it('sends income as money received, with what was kept back below nothing', async () => {
    const parts = [
      line({ account: '200', amountMinor: 130_000 }),
      line({ account: '410', amountMinor: -4_950 }),
    ];
    const income = await client.create(record({ kind: 'income', lines: [...parts, bank] }));
    expect(xero.get('BankTransactions', income)).toMatchObject({
      Type: 'RECEIVE',
      LineItems: [
        { UnitAmount: 1300, AccountCode: '200' },
        { UnitAmount: -49.5, AccountCode: '410' },
      ],
    });
    const back = await client.create(
      record({ id: 'record-2', kind: 'income_back', lines: [line({ account: '200' }), bank] }),
    );
    expect(xero.get('BankTransactions', back)).toMatchObject({ Type: 'SPEND' });
    const even = await client.create(
      record({
        id: 'record-3',
        kind: 'income_even',
        contactId: null,
        lines: [
          line({ account: '200', amountMinor: -500 }),
          line({ account: '410', amountMinor: 500 }),
        ],
      }),
    );
    expect(xero.get('ManualJournals', even)).toMatchObject({
      JournalLines: [{ LineAmount: -5 }, { LineAmount: 5 }],
    });
  });

  it('sends money owed as an invoice, ready to use where the link says so', async () => {
    const id = await client.create(
      record({ kind: 'owed', lines: [line({ account: '260' })], arriveAs: 'approved' }),
    );
    expect(xero.get('Invoices', id)).toMatchObject({ Type: 'ACCREC', Status: 'AUTHORISED' });
  });

  it('writes yen with no pence', async () => {
    const id = await client.create(
      record({ currency: 'JPY', amountMinor: 5000, lines: [line({ amountMinor: 5000 }), bank] }),
    );
    expect(xero.get('BankTransactions', id)).toMatchObject({ LineItems: [{ UnitAmount: 5000 }] });
  });

  it('makes nothing twice', async () => {
    const id = await client.create(record());
    expect(await client.create(record())).toBe(id);
    expect(xero.kept.BankTransactions).toHaveLength(1);
  });

  it('finds what it holds already by number, but not what was voided', async () => {
    const payment = await client.create(record());
    const award = await client.create(
      record({
        id: 'record-2',
        kind: 'award',
        number: 'FF-ABCDEF0002',
        lines: [line(), line({ account: '840', amountMinor: -125_050 })],
      }),
    );
    const invoice = await client.create(
      record({ id: 'record-3', kind: 'owed', number: 'FF-ABCDEF0003', lines: [line()] }),
    );
    const dated = '2026-11-03';
    const asked = [
      { kind: 'payment', number: 'FF-ABCDEF0001', dated, settles: null },
      { kind: 'award', number: 'FF-ABCDEF0002', dated, settles: null },
      { kind: 'owed', number: 'FF-ABCDEF0003', dated, settles: null },
      { kind: 'payment', number: 'FF-ABCDEF0009', dated, settles: null },
    ] as const;
    expect(await client.find(asked)).toEqual(
      new Map([
        ['FF-ABCDEF0001', payment],
        ['FF-ABCDEF0002', award],
        ['FF-ABCDEF0003', invoice],
      ]),
    );
    Object.assign(xero.get('Invoices', invoice) ?? {}, { Status: 'VOIDED' });
    expect([...(await client.find(asked)).keys()]).not.toContain('FF-ABCDEF0003');
  });
});

describe('reading where a record stands', () => {
  it.each([
    [{ Status: 'SUBMITTED' }, 'awaiting_approval'],
    [{ Status: 'AUTHORISED' }, 'approved'],
    [{ Status: 'AUTHORISED', IsReconciled: true }, 'reconciled'],
    [{ Status: 'DELETED' }, 'voided'],
  ])('reads %o', async (change, expected) => {
    const id = await client.create(record());
    Object.assign(xero.get('BankTransactions', id) ?? {}, change);
    const standings = await client.check([{ kind: 'payment', externalId: id, settles: false }]);
    expect(standings.get(id)?.status).toBe(expected);
  });

  it.each([
    ['/Date(1518685950940+0000)/', '2018-02-15'],
    ['2026-11-03T00:00:00', '2026-11-03'],
    ['soon', null],
    [null, null],
  ])('reads the day in %s', (value, day) => {
    expect(xeroDay(value)).toBe(day);
  });

  it('links to a record that has a page, and not to a payment that has none', () => {
    expect(xeroLink('bill', 'abc', false)).toContain('AccountsPayable');
    expect(xeroLink('award', 'abc', false)).toContain('Journal');
    expect(xeroLink('payment', 'abc', true)).toBeNull();
  });
});
