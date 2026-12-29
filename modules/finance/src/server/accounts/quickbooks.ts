// SPDX-License-Identifier: AGPL-3.0-or-later
//
// QuickBooks Online (ADR 0120), over its accounting API. The organisation's
// own app has a client id and secret, and a member then signs in to
// QuickBooks and picks a company. What that gives is a token for an hour
// and another to renew it with, which changes as it is used, so the worker
// keeps both (work.ts).
//
// An award is a journal entry. A payment is an expense, or a bill and then
// a payment against it. Money that comes back is a deposit, and so is
// income, with what a payment service kept as a line below nothing. Money
// owed is an invoice, with a payment against it for each receipt. QuickBooks has no
// draft of any of these, so all of them count as soon as they arrive. Tax is
// never worked out: outside the United States each record says it has none.
//
// Each create carries a request id made from the record's own, and what
// went before is looked up first, so a job that is run again makes nothing
// twice. Not every kind can be looked up by its number, so it is looked for
// among the day's records, by the number each note begins with.

import type { CodedLine } from '../../contracts/accounts-kept.ts';
import type { AccountsKind, LedgerStatus } from '../../contracts/index.ts';
import {
  quickbooksFaultSchema,
  quickbooksMadeSchema,
  quickbooksQuerySchema,
  quickbooksTokenErrorSchema,
  quickbooksTokensSchema,
  type QuickbooksEntity,
  type QuickbooksItem,
  type QuickbooksMade,
} from '../../contracts/quickbooks.ts';
import { ask, basic, bodyOf, checkBusy, ID, inChunks, majorOf, nameOf } from './calls.ts';
import type { PackageItem } from './coding.ts';
import {
  AccountsFailure,
  cutTo,
  plainDetail,
  type AccountsClient,
  type ContactSide,
  type NewTokens,
  type OutgoingRecord,
  type PackageCredentials,
  type PackageSignIn,
  type Standing,
} from './package.ts';

const SIGN_IN_URL = 'https://appcenter.intuit.com/connect/oauth2';
const TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const API = 'https://quickbooks.api.intuit.com/';
const TEST_API = 'https://sandbox-quickbooks.api.intuit.com/';
const SCOPE = 'com.intuit.quickbooks.accounting';
/** The version of the API's answers this was written for. */
const MINOR_VERSION = '75';
/** How many it is asked for at once. It would give 1,000, but an answer over a megabyte is not read. */
const PAGE = 100;
/** The most records one lookup names, which keeps its address short. */
const LOOKUP_SIZE = 50;

/** Accounts a line cannot go to by itself: they want a customer or a supplier, or take nothing. */
const CLOSED_ACCOUNTS = new Set(['Accounts Receivable', 'Accounts Payable', 'Non-Posting']);
/** The one category it has for a line. */
const CLASS = 'class';
/** Its code for a name that a customer, supplier or employee has already. */
const NAME_TAKEN = '6240';

type Transaction = Extract<
  QuickbooksMade,
  'Bill' | 'BillPayment' | 'Deposit' | 'Invoice' | 'JournalEntry' | 'Payment' | 'Purchase'
>;

/** The name of each in the address of its page, which its id here begins with. */
const pages = {
  Bill: 'bill',
  BillPayment: 'billpayment',
  Deposit: 'deposit',
  Invoice: 'invoice',
  JournalEntry: 'journal',
  Payment: 'recvpayment',
  Purchase: 'expense',
} as const satisfies Record<Transaction, string>;

function transactionOf(kind: AccountsKind, settles: boolean): Transaction {
  switch (kind) {
    case 'award':
    case 'income_even':
      return 'JournalEntry';
    case 'bill':
      return 'Bill';
    case 'payment':
      return settles ? 'BillPayment' : 'Purchase';
    case 'income_back':
      return 'Purchase';
    case 'owed':
      return 'Invoice';
    case 'owed_receipt':
      return settles ? 'Payment' : 'Deposit';
    case 'return':
    case 'repayment':
    case 'income':
      return 'Deposit';
  }
}

const externalOf = (type: Transaction, id: string): string => `${pages[type]}-${id}`;
/** QuickBooks's own id, from the one kept here. */
const ownId = (externalId: string): string => externalId.slice(externalId.indexOf('-') + 1);

const quoted = (value: string) => `'${value.replaceAll('\\', '').replaceAll("'", "\\'")}'`;
const named = (value: string) => ({ value });

/** Money that is gone from a record is how QuickBooks shows it was voided. The total of a journal is always 0, so its lines say. */
function standingOf(type: Transaction, item: QuickbooksItem): Standing {
  const lines = item.Line ?? [];
  const voided =
    type === 'JournalEntry'
      ? lines.length > 0 && lines.every((line) => (line.Amount ?? 0) === 0)
      : item.TotalAmt === 0;
  const status = ((): LedgerStatus => {
    if (voided) return 'voided';
    return (type === 'Bill' || type === 'Invoice') && item.Balance === 0 ? 'paid' : 'approved';
  })();
  return { status, paidOn: null };
}

/** Where Fairfold's number may stand on a record. QuickBooks can be set to number some of its own. */
const numbersOn = (item: QuickbooksItem): string[] =>
  [item.PrivateNote?.split(' ')[0], item.DocNumber, item.PaymentRefNum].filter(
    (number) => typeof number === 'string',
  );

/** Where to send a member to sign in and pick a company. */
export function quickbooksAddress(clientId: string, returnTo: string, state: string): string {
  const url = new URL(SIGN_IN_URL);
  for (const [name, value] of Object.entries({
    client_id: clientId,
    response_type: 'code',
    scope: SCOPE,
    redirect_uri: returnTo,
    state,
  })) {
    url.searchParams.set(name, value);
  }
  return url.href;
}

/** The tokens behind a member's sign-in. */
export function quickbooksSignIn({
  credentials: { accountName, secret },
  fetch,
}: {
  readonly credentials: Pick<PackageCredentials, 'accountName' | 'secret'>;
  readonly fetch: typeof globalThis.fetch;
}): PackageSignIn {
  async function tokens(form: Record<string, string>): Promise<NewTokens> {
    const response = await ask(fetch, TOKEN_URL, {
      method: 'POST',
      headers: {
        authorization: basic(accountName, secret),
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: new URLSearchParams(form).toString(),
    });
    checkBusy(response);
    const body = await bodyOf(response);
    const answered = quickbooksTokensSchema.safeParse(body);
    if (response.ok && answered.success) {
      const { access_token, refresh_token, expires_in } = answered.data;
      return { accessToken: access_token, refreshToken: refresh_token, seconds: expires_in };
    }
    // The code or the token has been used, has run out or was taken back in QuickBooks.
    const said = quickbooksTokenErrorSchema.safeParse(body).data?.error;
    throw new AccountsFailure(said === 'invalid_grant' ? 'sign_in_again' : 'signed_out', 'stops');
  }
  return {
    exchange: (code, returnTo) =>
      tokens({ grant_type: 'authorization_code', code, redirect_uri: returnTo }),
    renew: (refreshToken) => tokens({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  };
}

export interface QuickbooksOptions {
  readonly companyId: string;
  readonly accessToken: string;
  readonly testCompany: boolean;
  /** The outbound dispatcher's fetch. */
  readonly fetch: typeof fetch;
}

export function quickbooksClient(options: QuickbooksOptions): AccountsClient {
  const { companyId, accessToken, testCompany, fetch } = options;
  const base = `${testCompany ? TEST_API : API}v3/company/${encodeURIComponent(companyId)}/`;

  /** What it answers, or the codes and words it refuses with. */
  async function call(
    method: 'GET' | 'POST',
    path: string,
    query: Record<string, string>,
    body?: object,
  ): Promise<{ answer: unknown } | { codes: readonly string[]; detail: string | null }> {
    const url = new URL(path, base);
    for (const [name, value] of Object.entries({ ...query, minorversion: MINOR_VERSION })) {
      url.searchParams.set(name, value);
    }
    const response = await ask(fetch, url.href, {
      method,
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (response.status === 401) throw new AccountsFailure('sign_in_again', 'renew');
    if (response.status === 403) throw new AccountsFailure('not_allowed', 'stops');
    checkBusy(response);
    const answer = await bodyOf(response);
    // It has been known to answer 200 with a fault inside.
    const fault = quickbooksFaultSchema.safeParse(answer).data?.Fault;
    if (response.ok && fault === undefined) return { answer };
    const errors = fault?.Error ?? [];
    return {
      codes: errors.flatMap(({ code }) => (code ? [code] : [])),
      detail: plainDetail(errors.map(({ Message, Detail }) => Detail ?? Message ?? '').join(' ')),
    };
  }

  /** Every record of a kind that meets the condition. */
  async function read(entity: QuickbooksEntity, where = ''): Promise<QuickbooksItem[]> {
    const found: QuickbooksItem[] = [];
    for (;;) {
      const query = [
        `select * from ${entity}`,
        ...(where === '' ? [] : [`where ${where}`]),
        `startposition ${String(found.length + 1)} maxresults ${String(PAGE)}`,
      ].join(' ');
      const said = await call('GET', 'query', { query });
      if ('codes' in said) {
        throw new AccountsFailure('refused', 'refused', { detail: said.detail });
      }
      const body = quickbooksQuerySchema.safeParse(said.answer);
      if (!body.success) throw new AccountsFailure('package_failed', 'later');
      const page = body.data.QueryResponse[entity] ?? [];
      found.push(...page);
      if (page.length < PAGE) return found;
    }
  }

  /** Makes a record and answers with its id, or null where its name is taken. */
  async function tryToMake(
    entity: QuickbooksMade,
    body: object,
    requestId: string | null,
  ): Promise<string | null> {
    const query: Record<string, string> = requestId === null ? {} : { requestid: requestId };
    const said = await call('POST', entity.toLowerCase(), query, body);
    if ('codes' in said) {
      if (said.codes.includes(NAME_TAKEN)) return null;
      throw new AccountsFailure('refused', 'refused', { detail: said.detail });
    }
    const id = quickbooksMadeSchema.safeParse(said.answer).data?.[entity]?.Id;
    if (typeof id !== 'string' || !ID.test(id))
      throw new AccountsFailure('package_failed', 'later');
    return id;
  }

  const make = async (entity: QuickbooksMade, body: object, requestId: string) => {
    const id = await tryToMake(entity, body, requestId);
    if (id === null) {
      throw new AccountsFailure('refused', 'refused', {
        detail: 'That name or number is already used in QuickBooks.',
      });
    }
    return id;
  };

  let company: Promise<QuickbooksItem> | undefined;
  const readCompany = (): Promise<QuickbooksItem> =>
    (company ??= read('CompanyInfo').then(([found]) => {
      if (found === undefined) throw new AccountsFailure('not_allowed', 'stops');
      return found;
    }));

  /** Tax is left to the accounts. A company in the United States has no such field. */
  const noTax = async () =>
    (await readCompany()).Country === 'US' ? {} : { GlobalTaxCalculation: 'NotApplicable' };

  const bankOf = (record: OutgoingRecord): string => {
    const bank = record.lines.find((line) => line.bank)?.account ?? '';
    if (bank === '') throw new AccountsFailure('no_bank', 'refused');
    return bank;
  };

  const classOf = ({ options: chosen }: CodedLine) => {
    const option = chosen.find(({ categoryId }) => categoryId === CLASS);
    return option === undefined ? {} : { ClassRef: named(option.id) };
  };

  const soldAs = new Map<string, string>();
  /** QuickBooks bills for a product or service, so an account that money is owed to has one of its own. */
  async function serviceFor(account: string): Promise<string> {
    const known = soldAs.get(account);
    if (known !== undefined) return known;
    const name = `Fairfold ${account}`;
    const found = (await read('Item', `Name = ${quoted(name)}`)).find(
      (item) => item.IncomeAccountRef?.value === account,
    )?.Id;
    const id =
      found ??
      (await make(
        'Item',
        {
          Name: name,
          Description: 'Money owed to you, sent by Fairfold.',
          Type: 'Service',
          IncomeAccountRef: named(account),
        },
        `ff-item-${account}`,
      ));
    soldAs.set(account, id);
    return id;
  }

  /** The bill or invoice a payment settles, which has to be there still. */
  async function settled(type: 'Bill' | 'Invoice', externalId: string): Promise<QuickbooksItem> {
    const [found] = await read(type, `Id = ${quoted(ownId(externalId))}`);
    if (found === undefined || standingOf(type, found).status === 'voided') {
      throw new AccountsFailure('settled_gone', 'refused');
    }
    return found;
  }

  /** The body of the record, without what every kind has. */
  async function bodyFor(type: Transaction, record: OutgoingRecord): Promise<object> {
    const { number, currency, settles, contactId } = record;
    const amount = (amountMinor: number) => majorOf(amountMinor, currency);
    const total = amount(record.amountMinor);
    const lines = (detail: 'AccountBasedExpenseLineDetail' | 'DepositLineDetail') =>
      record.lines
        .filter((line) => !line.bank)
        .map((line) => ({
          Amount: amount(line.amountMinor),
          Description: line.about === '' ? number : line.about,
          DetailType: detail,
          [detail]: { AccountRef: named(line.account), ...classOf(line) },
        }));
    const against = (txnType: 'Bill' | 'Invoice') => [
      {
        Amount: total,
        LinkedTxn: [{ TxnId: ownId(settles ?? ''), TxnType: txnType }],
      },
    ];
    switch (type) {
      case 'JournalEntry':
        return {
          DocNumber: number,
          // It refuses a journal that says anything about tax for the whole.
          Line: record.lines.map((line) => ({
            Amount: Math.abs(amount(line.amountMinor)),
            Description: line.about === '' ? number : line.about,
            DetailType: 'JournalEntryLineDetail',
            JournalEntryLineDetail: {
              PostingType: line.amountMinor < 0 ? 'Credit' : 'Debit',
              AccountRef: named(line.account),
              ...classOf(line),
            },
          })),
        };
      case 'Bill':
        return {
          DocNumber: number,
          VendorRef: named(contactId ?? ''),
          DueDate: record.dueOn ?? record.dated,
          ...(await noTax()),
          Line: lines('AccountBasedExpenseLineDetail'),
        };
      case 'Purchase':
        return {
          DocNumber: number,
          PaymentType: 'Cash',
          AccountRef: named(bankOf(record)),
          ...(contactId === null ? {} : { EntityRef: { value: contactId, type: 'Vendor' } }),
          ...(await noTax()),
          Line: lines('AccountBasedExpenseLineDetail'),
        };
      case 'Deposit':
        return {
          DepositToAccountRef: named(bankOf(record)),
          ...(await noTax()),
          Line: lines('DepositLineDetail'),
        };
      case 'BillPayment': {
        const bill = await settled('Bill', settles ?? '');
        return {
          DocNumber: number,
          VendorRef: named(bill.VendorRef?.value ?? ''),
          PayType: 'Check',
          CheckPayment: { BankAccountRef: named(bankOf(record)), PrintStatus: 'NotSet' },
          TotalAmt: total,
          Line: against('Bill'),
        };
      }
      case 'Payment': {
        const invoice = await settled('Invoice', settles ?? '');
        return {
          PaymentRefNum: number,
          CustomerRef: named(invoice.CustomerRef?.value ?? ''),
          DepositToAccountRef: named(bankOf(record)),
          TotalAmt: total,
          Line: against('Invoice'),
        };
      }
      case 'Invoice': {
        const sold = [];
        for (const line of record.lines.filter(({ bank }) => !bank)) {
          sold.push({
            Amount: amount(line.amountMinor),
            Description: line.about === '' ? number : line.about,
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: {
              ItemRef: named(await serviceFor(line.account)),
              Qty: 1,
              UnitPrice: amount(line.amountMinor),
              ...classOf(line),
            },
          });
        }
        return {
          DocNumber: number,
          CustomerRef: named(contactId ?? ''),
          DueDate: record.dueOn ?? record.dated,
          ...(await noTax()),
          Line: sold,
        };
      }
    }
  }

  return {
    async organisation() {
      const { CompanyName: name } = await readCompany();
      const [preferences] = await read('Preferences');
      const currency = preferences?.CurrencyPrefs?.HomeCurrency?.value;
      if (currency === undefined || !/^[A-Z]{3}$/.test(currency)) {
        throw new AccountsFailure('package_failed', 'later');
      }
      return { name: nameOf(name ?? ''), currency };
    },

    async items() {
      const items: PackageItem[] = [];
      for (const account of await read('Account', 'Active = true')) {
        const { Id: id, AcctNum: number, AccountType: type } = account;
        if (!id || !ID.test(id) || CLOSED_ACCOUNTS.has(type ?? '')) continue;
        const name = nameOf(account.FullyQualifiedName ?? account.Name ?? '') || id;
        const bank = type === 'Bank';
        items.push({
          kind: bank ? 'bank' : 'account',
          id,
          parentId: null,
          name: number ? nameOf(`${number} ${name}`) : name,
          class: bank ? 'bank' : (account.Classification?.toLowerCase() ?? null),
        });
      }
      const [preferences] = await read('Preferences');
      if (preferences?.AccountingInfoPrefs?.ClassTrackingPerTxnLine === true) {
        items.push({ kind: 'category', id: CLASS, parentId: null, name: 'Class', class: null });
        for (const { Id: id, FullyQualifiedName, Name } of await read('Class', 'Active = true')) {
          if (!id || !ID.test(id)) continue;
          items.push({
            kind: 'option',
            id,
            parentId: CLASS,
            name: nameOf(FullyQualifiedName ?? Name ?? '') || id,
            class: null,
          });
        }
      }
      return items;
    },

    contactSide(kind, settles) {
      // Donors are neither suppliers nor customers, so the note says whom income is from.
      if (kind === 'income_back') return null;
      const type = transactionOf(kind, settles);
      if (type === 'Bill' || type === 'Purchase') return 'payee';
      return type === 'Invoice' ? 'payer' : null;
    },

    async contact({ id, name, side }) {
      // A colon splits a name into a parent and a child.
      const known = nameOf(name.replaceAll(':', ' '), 90);
      if (known === '') {
        throw new AccountsFailure('refused', 'refused', { detail: 'The payee has no name.' });
      }
      const kinds = {
        payee: ['Vendor', 'supplier'],
        payer: ['Customer', 'customer'],
      } as const satisfies Record<ContactSide, unknown>;
      const [entity, word] = kinds[side];
      // Suppliers, customers and employees share one set of names, so the same person needs two.
      const names = [known, `${known} (${word})`];
      for (const one of names) {
        const [found] = await read(entity, `DisplayName = ${quoted(one)}`);
        if (typeof found?.Id === 'string') return found.Id;
      }
      for (const [at, one] of names.entries()) {
        const made = await tryToMake(
          entity,
          { DisplayName: one, PrintOnCheckName: known },
          id === null ? null : `ff-${side}-${String(at)}-${id}`,
        );
        if (made !== null) return made;
      }
      throw new AccountsFailure('refused', 'refused', {
        detail: `QuickBooks has the name ${known} already, for someone who is not a ${word}.`,
      });
    },

    async find(records) {
      const found = new Map<string, string>();
      const groups = Map.groupBy(records, ({ kind, settles, dated }) =>
        JSON.stringify([transactionOf(kind, settles !== null), dated]),
      );
      for (const group of groups.values()) {
        const [first] = group;
        if (first === undefined) continue;
        const type = transactionOf(first.kind, first.settles !== null);
        const numbers = new Set(group.map((record) => record.number));
        for (const item of await read(type, `TxnDate = ${quoted(first.dated)}`)) {
          const number = numbersOn(item).find((one) => numbers.has(one));
          if (number === undefined || !item.Id) continue;
          if (standingOf(type, item).status === 'voided') continue;
          found.set(number, externalOf(type, item.Id));
        }
      }
      return found;
    },

    async create(record) {
      const type = transactionOf(record.kind, record.settles !== null);
      // Where no contact says whom it is for, the note does.
      const words = [
        record.number,
        record.detail,
        record.contactId === null ? record.partyName : '',
      ];
      const body = {
        TxnDate: record.dated,
        PrivateNote: cutTo(words.filter((word) => word !== '').join(' '), 1000),
        ...(await bodyFor(type, record)),
      };
      return externalOf(type, await make(type, body, `ff-${record.id}-${String(record.attempt)}`));
    },

    async check(records) {
      const standings = new Map<string, Standing>();
      const groups = Map.groupBy(records, (held) => transactionOf(held.kind, held.settles));
      for (const [type, group] of groups) {
        for (const some of inChunks(group, LOOKUP_SIZE)) {
          const ids = some.map((held) => quoted(ownId(held.externalId)));
          const items = await read(type, `Id in (${ids.join(', ')})`);
          const byId = new Map(items.map((item) => [item.Id, item]));
          for (const { externalId } of some) {
            const item = byId.get(ownId(externalId));
            standings.set(
              externalId,
              item === undefined ? { status: 'missing', paidOn: null } : standingOf(type, item),
            );
          }
        }
      }
      return standings;
    },
  };
}

/** The record's own page in QuickBooks. */
export function quickbooksLink(externalId: string, testCompany: boolean): string {
  const [page = '', id = ''] = externalId.split('-');
  const host = testCompany ? 'app.sandbox.qbo.intuit.com' : 'app.qbo.intuit.com';
  return `https://${host}/app/${encodeURIComponent(page)}?txnId=${encodeURIComponent(id)}`;
}
