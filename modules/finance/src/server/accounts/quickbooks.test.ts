// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeEach, describe, expect, it } from 'vitest';

import type { CodedLine } from '../../contracts/accounts-kept.ts';
import type { AccountsClient, OutgoingRecord } from './package.ts';
import {
  quickbooksApp,
  quickbooksCompany,
  quickbooksReturn,
  QuickbooksStandIn,
} from './quickbooks-stand-in.ts';
import {
  quickbooksAddress,
  quickbooksClient,
  quickbooksLink,
  quickbooksSignIn,
} from './quickbooks.ts';

let books: QuickbooksStandIn;
let client: AccountsClient;

const signIn = () => quickbooksSignIn({ credentials: quickbooksApp, fetch: books.fetch });
const open = async (testCompany = false): Promise<AccountsClient> => {
  const { accessToken } = await signIn().exchange(books.code(), quickbooksReturn);
  return quickbooksClient({
    companyId: quickbooksCompany,
    accessToken,
    testCompany,
    fetch: books.fetch,
  });
};

beforeEach(async () => {
  books = new QuickbooksStandIn();
  client = await open();
});

const line = (change: Partial<CodedLine> = {}): CodedLine => ({
  account: '60',
  name: null,
  bank: false,
  amountMinor: 125_050,
  about: 'Young Makers Fund',
  options: [],
  ...change,
});
const bank = line({ account: '35', bank: true });
const restricted = {
  categoryId: 'class',
  category: 'Class',
  id: '5000000000000000001',
  name: 'Restricted',
  code: null,
};

const party = { id: '00000000-0000-4000-8000-000000000001', name: 'Riverside Community Trust' };
const payee = () => client.contact({ ...party, side: 'payee' });
const payer = () => client.contact({ ...party, side: 'payer' });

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
  partyName: party.name,
  contactId: null,
  lines: [line(), bank],
  settles: null,
  arriveAs: 'approved',
  journalId: null,
  ...change,
});
const second = { id: '00000000-0000-4000-9000-000000000002', number: 'FF-ABCDEF0002' };

const own = (externalId: string) => externalId.split('-')[1] ?? '';

describe('signing in', () => {
  it('sends a member to Intuit with where to come back to and what to bring', () => {
    const url = new URL(quickbooksAddress('client', quickbooksReturn, '1.note'));
    expect(url.origin + url.pathname).toBe('https://appcenter.intuit.com/connect/oauth2');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client',
      response_type: 'code',
      scope: 'com.intuit.quickbooks.accounting',
      redirect_uri: quickbooksReturn,
      state: '1.note',
    });
  });

  it('swaps a code for tokens, once', async () => {
    const code = books.code();
    expect(await signIn().exchange(code, quickbooksReturn)).toEqual({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      seconds: 3600,
    });
    await expect(signIn().exchange(code, quickbooksReturn)).rejects.toMatchObject({
      problem: 'sign_in_again',
      then: 'stops',
    });
  });

  it('renews with the token it was last given, and with no older one', async () => {
    const { refreshToken } = await signIn().renew('refresh-1');
    expect(refreshToken).toBe('refresh-2');
    await expect(signIn().renew('refresh-1')).rejects.toMatchObject({ problem: 'sign_in_again' });
  });

  it('tells a wrong client secret from a sign-in that has ended', async () => {
    const wrong = quickbooksSignIn({
      credentials: { ...quickbooksApp, secret: 'not-it' },
      fetch: books.fetch,
    });
    await expect(wrong.renew('refresh-1')).rejects.toMatchObject({
      problem: 'signed_out',
      then: 'stops',
    });
  });

  it('asks for a new token when one runs out part way through', async () => {
    books.expire();
    await expect(client.organisation()).rejects.toMatchObject({
      problem: 'sign_in_again',
      then: 'renew',
    });
  });

  it("asks Intuit's test address for a test company", async () => {
    books = new QuickbooksStandIn({ testCompany: true });
    expect(await (await open(true)).organisation()).toMatchObject({ name: 'Synthetic Giving' });
    await expect((await open(false)).organisation()).rejects.toMatchObject({
      problem: 'unreachable',
    });
  });
});

describe('what QuickBooks answers when it cannot', () => {
  it.each([
    [403, 'not_allowed', 'stops'],
    [429, 'busy', 'later'],
    [503, 'package_failed', 'later'],
  ])('reads %i', async (status, problem, then) => {
    books.next.push(() => new Response('{}', { status }));
    await expect(client.organisation()).rejects.toMatchObject({ problem, then });
  });

  it("keeps QuickBooks's own words for a record it refuses", async () => {
    await expect(
      client.create(record({ contactId: await payee(), lines: [line({ account: '999' }), bank] })),
    ).rejects.toMatchObject({
      problem: 'refused',
      then: 'refused',
      detail: 'Invalid Reference Id : Accounts element id 999 not found',
    });
  });

  it('reads a fault that comes with a good status', async () => {
    const Fault = { Error: [{ Message: 'No', Detail: 'Not today', code: '6000' }] };
    books.next.push(() => Response.json({ Fault }));
    await expect(client.contact({ ...party, side: 'payee' })).rejects.toMatchObject({
      problem: 'refused',
      detail: 'Not today',
    });
  });
});

describe('the accounts and categories', () => {
  it('reads whose accounts they are', async () => {
    expect(await client.organisation()).toEqual({ name: 'Synthetic Giving', currency: 'GBP' });
  });

  it('lists what a line can go to, by name, and leaves out what needs a customer or supplier', async () => {
    const items = await client.items();
    expect(items.filter(({ kind }) => kind === 'account').map(({ name }) => name)).toEqual([
      '5000 Grants awarded',
      'Youth grants',
      'Grants payable',
      'Grants returned',
    ]);
    expect(items.filter(({ kind }) => kind === 'bank')).toEqual([
      { kind: 'bank', id: '35', parentId: null, name: 'Current account', class: 'bank' },
    ]);
    expect(items.filter(({ parentId }) => parentId === 'class').map(({ name }) => name)).toEqual([
      'Restricted',
      'Unrestricted:Core',
    ]);
  });

  it('offers no class where the company does not use them on each line', async () => {
    books.classes = false;
    expect((await client.items()).some(({ kind }) => kind === 'category')).toBe(false);
    expect(books.calls).not.toContain('GET Class');
  });
});

describe('a payee', () => {
  it('is a supplier, made once and found by name after that', async () => {
    const id = await payee();
    expect(await payee()).toBe(id);
    expect(books.kept.Vendor).toMatchObject([{ DisplayName: party.name }]);
  });

  it('is a customer under a name of its own where they are a supplier already', async () => {
    await payee();
    const id = await payer();
    expect(books.get('Customer', id)).toMatchObject({
      DisplayName: 'Riverside Community Trust (customer)',
    });
    expect(await payer()).toBe(id);
  });

  it("copes with a quote and a colon in someone's name", async () => {
    const id = await client.contact({ ...party, name: "O'Neill: Youth", side: 'payee' });
    expect(books.get('Vendor', id)).toMatchObject({ DisplayName: "O'Neill Youth" });
    expect(await client.contact({ ...party, name: "O'Neill: Youth", side: 'payee' })).toBe(id);
  });

  it('is named only on what is bought from them or billed to them', () => {
    expect(client.contactSide('payment', false)).toBe('payee');
    expect(client.contactSide('bill', false)).toBe('payee');
    expect(client.contactSide('owed', false)).toBe('payer');
    for (const kind of ['award', 'return', 'repayment', 'owed_receipt'] as const) {
      expect(client.contactSide(kind, false)).toBeNull();
    }
    expect(client.contactSide('payment', true)).toBeNull();
  });
});

describe('sending', () => {
  it('sends a payment as an expense from the bank account, with no tax', async () => {
    const contactId = await payee();
    const id = await client.create(
      record({ contactId, lines: [line({ options: [restricted] }), bank] }),
    );
    expect(id).toMatch(/^expense-\d+$/);
    expect(books.get('Purchase', own(id))).toMatchObject({
      PaymentType: 'Cash',
      TxnDate: '2026-11-03',
      DocNumber: 'FF-ABCDEF0001',
      PrivateNote: 'FF-ABCDEF0001 Young Makers Fund',
      AccountRef: { value: '35' },
      EntityRef: { value: contactId, type: 'Vendor' },
      GlobalTaxCalculation: 'NotApplicable',
      Line: [
        {
          Amount: 1250.5,
          Description: 'Young Makers Fund',
          DetailType: 'AccountBasedExpenseLineDetail',
          AccountBasedExpenseLineDetail: {
            AccountRef: { value: '60' },
            ClassRef: { value: restricted.id },
          },
        },
      ],
    });
  });

  it('says nothing of tax to a company in the United States', async () => {
    books.company = { ...books.company, Country: 'US' };
    const id = await client.create(record({ contactId: await payee() }));
    expect(books.get('Purchase', own(id))).not.toHaveProperty('GlobalTaxCalculation');
  });

  it('sends an award as a journal that balances', async () => {
    const id = await client.create(
      record({
        kind: 'award',
        lines: [
          line({ amountMinor: 100_000 }),
          line({ account: '61', amountMinor: 25_050 }),
          line({ account: '80', amountMinor: -125_050 }),
        ],
      }),
    );
    const detail = (PostingType: string, value: string) => ({ PostingType, AccountRef: { value } });
    expect(books.get('JournalEntry', own(id))).toMatchObject({
      PrivateNote: 'FF-ABCDEF0001 Young Makers Fund Riverside Community Trust',
      Line: [
        { Amount: 1000, JournalEntryLineDetail: detail('Debit', '60') },
        { Amount: 250.5, JournalEntryLineDetail: detail('Debit', '61') },
        { Amount: 1250.5, JournalEntryLineDetail: detail('Credit', '80') },
      ],
    });
  });

  it('sends a bill, and then a payment that pays it off', async () => {
    const contactId = await payee();
    const bill = await client.create(
      record({ kind: 'bill', contactId, dueOn: '2026-12-01', lines: [line()] }),
    );
    expect(books.get('Bill', own(bill))).toMatchObject({
      DueDate: '2026-12-01',
      VendorRef: { value: contactId },
      Balance: 1250.5,
    });
    const held = { kind: 'bill', externalId: bill, settles: false } as const;
    expect((await client.check([held])).get(bill)?.status).toBe('approved');
    const paid = await client.create(record({ ...second, settles: bill, lines: [bank] }));
    expect(books.get('BillPayment', own(paid))).toMatchObject({
      VendorRef: { value: contactId },
      PayType: 'Check',
      CheckPayment: { BankAccountRef: { value: '35' } },
      TotalAmt: 1250.5,
      Line: [{ Amount: 1250.5, LinkedTxn: [{ TxnId: own(bill), TxnType: 'Bill' }] }],
    });
    expect(
      await client.check([
        held,
        { kind: 'payment', externalId: paid, settles: true },
        { kind: 'payment', externalId: 'expense-999', settles: false },
      ]),
    ).toEqual(
      new Map([
        [bill, { status: 'paid', paidOn: null }],
        [paid, { status: 'approved', paidOn: null }],
        ['expense-999', { status: 'missing', paidOn: null }],
      ]),
    );
  });

  it('pays no bill that was voided or removed', async () => {
    const bill = await client.create(
      record({ kind: 'bill', contactId: await payee(), lines: [line()] }),
    );
    Object.assign(books.get('Bill', own(bill)) ?? {}, { TotalAmt: 0, Balance: 0 });
    for (const settles of [bill, 'bill-999']) {
      await expect(
        client.create(record({ ...second, settles, lines: [bank] })),
      ).rejects.toMatchObject({ problem: 'settled_gone', then: 'refused' });
    }
  });

  it('sends money owed as an invoice for a service that goes to its account', async () => {
    const contactId = await payer();
    const owed = record({ kind: 'owed', contactId, lines: [line({ account: '90' })] });
    const id = await client.create(owed);
    const [service] = books.kept.Item;
    expect(service).toMatchObject({
      Name: 'Fairfold 90',
      Type: 'Service',
      IncomeAccountRef: { value: '90' },
    });
    expect(books.get('Invoice', own(id))).toMatchObject({
      CustomerRef: { value: contactId },
      Line: [{ Amount: 1250.5, SalesItemLineDetail: { ItemRef: { value: service?.['Id'] } } }],
    });
    // Another job, later, finds the service there.
    const later = await open();
    await later.create({ ...owed, ...second });
    expect(books.kept.Item).toHaveLength(1);

    const receipt = await later.create(
      record({
        id: '00000000-0000-4000-9000-000000000003',
        number: 'FF-ABCDEF0003',
        kind: 'owed_receipt',
        settles: id,
        lines: [bank],
      }),
    );
    expect(books.get('Payment', own(receipt))).toMatchObject({
      PaymentRefNum: 'FF-ABCDEF0003',
      CustomerRef: { value: contactId },
      DepositToAccountRef: { value: '35' },
    });
    expect(books.get('Invoice', own(id))).toMatchObject({ Balance: 0 });
  });

  it('sends money that comes back as a deposit, whose note says whom it is from', async () => {
    const id = await client.create(
      record({ kind: 'repayment', lines: [line({ account: '90' }), bank] }),
    );
    expect(books.get('Deposit', own(id))).toMatchObject({
      PrivateNote: 'FF-ABCDEF0001 Young Makers Fund Riverside Community Trust',
      DepositToAccountRef: { value: '35' },
      Line: [{ Amount: 1250.5, DepositLineDetail: { AccountRef: { value: '90' } } }],
    });
  });

  it('sends income as a deposit, with a fee kept back as a line below nothing', async () => {
    const income = {
      partyName: 'Donations',
      amountMinor: 97_00,
      lines: [
        line({ account: '90', amountMinor: 100_00, about: 'Gifts' }),
        line({ amountMinor: -3_00, about: 'Payment fees' }),
        line({ account: '35', bank: true, amountMinor: 97_00 }),
      ],
    };
    expect(client.contactSide('income', false)).toBeNull();
    const id = await client.create(record({ ...income, kind: 'income' }));
    expect(books.get('Deposit', own(id))).toMatchObject({
      TotalAmt: 97,
      PrivateNote: 'FF-ABCDEF0001 Young Makers Fund Donations',
      Line: [{ Amount: 100 }, { Amount: -3 }],
    });

    expect(client.contactSide('income_back', false)).toBeNull();
    const back = await client.create(record({ ...income, ...second, kind: 'income_back' }));
    const expense = books.get('Purchase', own(back));
    expect(expense).toMatchObject({ TotalAmt: 97, AccountRef: { value: '35' } });
    expect(expense).not.toHaveProperty('EntityRef');
  });

  it('sends income that came to nothing at the bank as a journal', async () => {
    const id = await client.create(
      record({
        kind: 'income_even',
        amountMinor: 0,
        lines: [line({ account: '90', amountMinor: -20_00 }), line({ amountMinor: 20_00 })],
      }),
    );
    expect(id).toMatch(/^journal-/);
  });

  it('makes nothing twice, and sends again what was put right', async () => {
    const contactId = await payee();
    const id = await client.create(record({ contactId }));
    expect(await client.create(record({ contactId }))).toBe(id);
    expect(books.kept.Purchase).toHaveLength(1);
    expect(await client.create(record({ contactId, attempt: 1 }))).not.toBe(id);
  });

  it('finds what it holds already, whatever its kind, but not what was voided', async () => {
    const contactId = await payee();
    const payment = await client.create(record({ contactId }));
    const back = await client.create(record({ ...second, kind: 'return' }));
    const asked = [
      { kind: 'payment', number: 'FF-ABCDEF0001', dated: '2026-11-03', settles: null },
      { kind: 'return', number: 'FF-ABCDEF0002', dated: '2026-11-03', settles: null },
      { kind: 'return', number: 'FF-ABCDEF0009', dated: '2026-11-03', settles: null },
    ] as const;
    expect(await client.find(asked)).toEqual(
      new Map([
        ['FF-ABCDEF0001', payment],
        ['FF-ABCDEF0002', back],
      ]),
    );
    Object.assign(books.get('Deposit', own(back)) ?? {}, { TotalAmt: 0 });
    expect([...(await client.find(asked)).keys()]).toEqual(['FF-ABCDEF0001']);
  });

  it('reads a day with more records than one answer holds', async () => {
    for (let at = 0; at < 1000; at += 1) {
      books.kept.Deposit.push({ Id: `x${String(at)}`, TxnDate: '2026-11-03', TotalAmt: 1 });
    }
    const id = await client.create(record({ kind: 'return' }));
    const asked = [
      { kind: 'return', number: 'FF-ABCDEF0001', dated: '2026-11-03', settles: null },
    ] as const;
    expect((await client.find(asked)).get('FF-ABCDEF0001')).toBe(id);
  });
});

describe('reading where a record stands', () => {
  it('reads a journal as voided by its lines, since it has no total', async () => {
    const id = await client.create(
      record({ kind: 'award', lines: [line(), line({ account: '80', amountMinor: -125_050 })] }),
    );
    const held = [{ kind: 'award', externalId: id, settles: false }] as const;
    expect((await client.check(held)).get(id)?.status).toBe('approved');
    Object.assign(books.get('JournalEntry', own(id)) ?? {}, {
      Line: [{ Amount: 0 }, { Amount: 0 }],
    });
    expect((await client.check(held)).get(id)?.status).toBe('voided');
  });

  it("links to a record's page, in the company it is in", () => {
    expect(quickbooksLink('bill-145', false)).toBe('https://app.qbo.intuit.com/app/bill?txnId=145');
    expect(quickbooksLink('journal-9', true)).toBe(
      'https://app.sandbox.qbo.intuit.com/app/journal?txnId=9',
    );
  });
});
