// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Xero (ADR 0073), over its accounting API. The organisation's own app
// signs in with its client id and secret (Xero's custom connection, OAuth
// client credentials), which belongs to one set of accounts, so no tenant
// id is asked for and there is no refresh token to keep. A token lives for
// one job, in memory.
//
// An award is a manual journal. A payment is a spend money transaction, or
// a bill and then a payment against it. Money that comes back is a receive
// money transaction. Money owed is a sales invoice, with a payment against
// it for each receipt. Tax is never worked out: every line says it has none.
//
// Each create carries an idempotency key made from the record's id, and
// what went before is looked up by number first, so a job that is run
// again makes nothing twice.

import { currencyOf, minorDigitsOf } from '@pixel-scientists/domain/platform';

import type { CodedLine } from '../../contracts/accounts-kept.ts';
import type { AccountsKind, LedgerStatus } from '../../contracts/index.ts';
import {
  xeroAccountsSchema,
  xeroAnswerSchema,
  xeroCategoriesSchema,
  xeroErrorSchema,
  xeroItemsSchema,
  xeroOrganisationsSchema,
  xeroTokenSchema,
  type XeroItem,
  type XeroSchema,
} from '../../contracts/xero.ts';
import type { PackageItem } from './coding.ts';
import {
  AccountsFailure,
  cutTo,
  plainDetail,
  type AccountsClient,
  type HeldRecord,
  type OutgoingRecord,
  type PackageCredentials,
  type Standing,
} from './package.ts';

const TOKEN_URL = 'https://identity.xero.com/connect/token';
const API = 'https://api.xero.com/api.xro/2.0/';
const SCOPES = [
  'accounting.invoices',
  'accounting.payments',
  'accounting.banktransactions',
  'accounting.manualjournals',
  'accounting.contacts',
  'accounting.settings.read',
].join(' ');
const TIMEOUT_MS = 20_000;
/** How long to wait where Xero says to and not for how long. */
const WAIT_SECONDS = 60;
/** The most records one lookup names, which keeps its address short. */
const LOOKUP_SIZE = 25;

type Resource = 'Invoices' | 'Payments' | 'BankTransactions' | 'ManualJournals';

const idNames = {
  Invoices: 'InvoiceID',
  Payments: 'PaymentID',
  BankTransactions: 'BankTransactionID',
  ManualJournals: 'ManualJournalID',
} as const satisfies Record<Resource, string>;

function resourceOf(kind: AccountsKind, settles: boolean): Resource {
  if (settles) return 'Payments';
  if (kind === 'award') return 'ManualJournals';
  if (kind === 'bill' || kind === 'owed') return 'Invoices';
  return 'BankTransactions';
}

/** An account's code as the database keeps it. */
const CODE = /^[A-Za-z0-9 ._:/#-]{1,100}$/;
/** Accounts Xero posts to itself, which refuse a line. */
const OWN_ACCOUNTS = new Set(['DEBTORS', 'CREDITORS']);

const nameOf = (name: string): string => cutTo(plainDetail(name) ?? '', 200);

/** Xero's date, such as `/Date(1518685950940+0000)/` or an ISO day, as a day. */
export function xeroDay(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const millis = /^\/Date\((-?\d{1,15})(?:[+-]\d{4})?\)\/$/.exec(value)?.[1];
  if (millis !== undefined) return new Date(Number(millis)).toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0] ?? null;
}

function standingOf(resource: Resource, item: XeroItem): Standing {
  const paidOn = xeroDay(item.FullyPaidOnDate);
  const status = ((): LedgerStatus => {
    switch (item.Status) {
      case 'DRAFT':
        return 'draft';
      case 'SUBMITTED':
        return 'awaiting_approval';
      case 'PAID':
        return 'paid';
      case 'VOIDED':
      case 'DELETED':
        return 'voided';
      default:
        return item.IsReconciled === true ? 'reconciled' : 'approved';
    }
  })();
  return { status, paidOn: resource === 'Invoices' && status === 'paid' ? paidOn : null };
}

const quoted = (value: string) => `"${value.replaceAll('\\', '').replaceAll('"', '\\"')}"`;

function inChunks<T>(values: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < values.length; start += size) {
    chunks.push(values.slice(start, start + size));
  }
  return chunks;
}

const majorOf = (amountMinor: number, currency: string): number =>
  amountMinor / 10 ** minorDigitsOf(currencyOf(currency));

const trackingOf = (line: CodedLine) =>
  line.options.map((option) => ({
    TrackingCategoryID: option.categoryId,
    Name: option.category,
    Option: option.name,
  }));

export interface XeroOptions {
  readonly credentials: PackageCredentials;
  /** The outbound dispatcher's fetch. */
  readonly fetch: typeof fetch;
}

export function xeroClient({ credentials, fetch }: XeroOptions): AccountsClient {
  let token: string | undefined;

  async function ask(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new AccountsFailure('unreachable', 'later');
    }
  }

  function wait(response: Response): AccountsFailure {
    const seconds = Number(response.headers.get('retry-after'));
    return new AccountsFailure('busy', 'later', {
      waitSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : WAIT_SECONDS,
    });
  }

  const bodyOf = async (response: Response): Promise<unknown> => {
    try {
      return await response.json();
    } catch {
      return null;
    }
  };

  async function signIn(): Promise<string> {
    if (token !== undefined) return token;
    const { accountName, secret } = credentials;
    const response = await ask(TOKEN_URL, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${accountName}:${secret}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: new URLSearchParams({ grant_type: 'client_credentials', scope: SCOPES }).toString(),
    });
    if (response.status === 429) throw wait(response);
    if (response.status >= 500) throw new AccountsFailure('package_failed', 'later');
    const body = await bodyOf(response);
    const answered = xeroTokenSchema.safeParse(body);
    if (response.ok && answered.success) {
      token = answered.data.access_token;
      return token;
    }
    const said = xeroErrorSchema.safeParse(body).data?.error;
    throw new AccountsFailure(
      said === 'invalid_scope' || said === 'unauthorized_client' ? 'not_allowed' : 'signed_out',
      'stops',
    );
  }

  async function call(
    method: 'GET' | 'PUT',
    path: string,
    options: { query?: Record<string, string>; body?: unknown; key?: string } = {},
  ): Promise<Record<string, unknown>> {
    const url = new URL(path, API);
    for (const [name, value] of Object.entries(options.query ?? {})) {
      url.searchParams.set(name, value);
    }
    const once = async () =>
      ask(url.href, {
        method,
        headers: {
          authorization: `Bearer ${await signIn()}`,
          accept: 'application/json',
          ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(options.key === undefined ? {} : { 'idempotency-key': options.key }),
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
    let response = await once();
    if (response.status === 401) {
      // A token can run out part way through a long job. One that is new and refused is no good.
      token = undefined;
      response = await once();
    }
    if (response.ok) {
      const body = xeroAnswerSchema.safeParse(await bodyOf(response));
      if (!body.success) throw new AccountsFailure('package_failed', 'later');
      return body.data;
    }
    if (response.status === 401) throw new AccountsFailure('signed_out', 'stops');
    if (response.status === 403) throw new AccountsFailure('not_allowed', 'stops');
    if (response.status === 429) throw wait(response);
    if (response.status >= 500) throw new AccountsFailure('package_failed', 'later');
    const said = xeroErrorSchema.safeParse(await bodyOf(response)).data;
    const problems = (said?.Elements ?? [])
      .flatMap((element) => element.ValidationErrors ?? [])
      .map((problem) => problem.Message ?? '')
      .filter((message) => message !== '');
    throw new AccountsFailure('refused', 'refused', {
      detail: plainDetail(
        problems.length > 0 ? problems.join(' ') : (said?.Message ?? said?.Detail ?? ''),
      ),
    });
  }

  async function read<T>(
    path: string,
    name: string,
    schema: XeroSchema<T>,
    query?: Record<string, string>,
  ): Promise<T> {
    const body = await call('GET', path, query === undefined ? {} : { query });
    const parsed = schema.safeParse(body[name] ?? []);
    if (!parsed.success) throw new AccountsFailure('package_failed', 'later');
    return parsed.data;
  }

  async function make(
    resource: Resource | 'Contacts',
    idName: string,
    body: object,
    key: string,
  ): Promise<string> {
    const answered = await call('PUT', resource, { body: { [resource]: [body] }, key });
    const [made] = xeroItemsSchema.safeParse(answered[resource]).data ?? [];
    const id = made?.[idName];
    if (typeof id !== 'string') throw new AccountsFailure('package_failed', 'later');
    return id;
  }

  const byId = async (resource: Resource, ids: readonly string[]): Promise<XeroItem[]> => {
    const found: XeroItem[] = [];
    for (const some of inChunks(ids, LOOKUP_SIZE)) {
      const query: Record<string, string> =
        resource === 'Invoices'
          ? { IDs: some.join(',') }
          : { where: some.map((id) => `${idNames[resource]}==guid(${quoted(id)})`).join(' OR ') };
      found.push(...(await read(resource, resource, xeroItemsSchema, query)));
    }
    return found;
  };

  /** Refuses to settle a bill or invoice that Xero would not take a payment for, in words that say why. */
  async function checkSettled(id: string): Promise<void> {
    const [invoice] = await byId('Invoices', [id]);
    const status = invoice === undefined ? 'voided' : standingOf('Invoices', invoice).status;
    if (status === 'draft' || status === 'awaiting_approval') {
      throw new AccountsFailure('waits_for_approval', 'refused');
    }
    if (status === 'voided') throw new AccountsFailure('settled_gone', 'refused');
  }

  function linesOf(record: OutgoingRecord) {
    return record.lines
      .filter((line) => !line.bank)
      .map((line) => ({
        Description: line.about === '' ? record.number : line.about,
        Quantity: 1,
        UnitAmount: majorOf(line.amountMinor, record.currency),
        AccountCode: line.account,
        Tracking: trackingOf(line),
      }));
  }

  const bankOf = (record: OutgoingRecord): string => {
    const bank = record.lines.find((line) => line.bank)?.account ?? '';
    if (bank === '') throw new AccountsFailure('no_bank', 'refused');
    return bank;
  };

  return {
    async organisation() {
      const [found] = await read('Organisation', 'Organisations', xeroOrganisationsSchema);
      if (found === undefined) throw new AccountsFailure('not_allowed', 'stops');
      return { name: nameOf(found.Name), currency: found.BaseCurrency };
    },

    async items() {
      const accounts = await read('Accounts', 'Accounts', xeroAccountsSchema, {
        where: 'Status=="ACTIVE"',
      });
      const categories = await read(
        'TrackingCategories',
        'TrackingCategories',
        xeroCategoriesSchema,
      );
      const items: PackageItem[] = [];
      for (const account of accounts) {
        const bank = account.Type === 'BANK';
        // A bank account may have no code, so it goes by its id.
        const id = bank ? account.AccountID : (account.Code ?? '');
        if (!CODE.test(id) || OWN_ACCOUNTS.has(account.SystemAccount ?? '')) continue;
        items.push({
          kind: bank ? 'bank' : 'account',
          id,
          parentId: null,
          name: nameOf(account.Name) || id,
          class: bank ? 'bank' : (account.Class?.toLowerCase() ?? null),
        });
      }
      for (const { TrackingCategoryID: id, Name: name, Status: status, Options } of categories) {
        if (status !== undefined && status !== 'ACTIVE') continue;
        items.push({ kind: 'category', id, parentId: null, name: nameOf(name) || id, class: null });
        for (const option of Options ?? []) {
          if (option.Status !== undefined && option.Status !== 'ACTIVE') continue;
          items.push({
            kind: 'option',
            id: option.TrackingOptionID,
            parentId: id,
            name: nameOf(option.Name) || option.TrackingOptionID,
            class: null,
          });
        }
      }
      return items;
    },

    async contact({ id, name }) {
      const known = nameOf(name);
      if (known === '') {
        throw new AccountsFailure('refused', 'refused', { detail: 'The payee has no name.' });
      }
      const contacts = xeroItemsSchema;
      for (const where of [`ContactNumber==${quoted(id)}`, `Name==${quoted(known)}`]) {
        const [found] = await read('Contacts', 'Contacts', contacts, { where });
        if (typeof found?.ContactID === 'string') return found.ContactID;
      }
      return make('Contacts', 'ContactID', { Name: known, ContactNumber: id }, `fairfold-${id}`);
    },

    async find(records) {
      const found = new Map<string, string>();
      const groups = Map.groupBy(records, ({ kind, settles }) =>
        resourceOf(kind, settles !== null),
      );
      for (const [resource, group] of groups) {
        for (const some of inChunks(group, LOOKUP_SIZE)) {
          const numbers = some.map((record) => record.number);
          const query: Record<string, string> =
            resource === 'Invoices'
              ? { InvoiceNumbers: numbers.join(',') }
              : {
                  where: numbers
                    .map((number) =>
                      resource === 'ManualJournals'
                        ? `Narration.StartsWith(${quoted(number)})`
                        : `Reference==${quoted(number)}`,
                    )
                    .join(' OR '),
                };
          for (const item of await read(resource, resource, xeroItemsSchema, query)) {
            if (standingOf(resource, item).status === 'voided') continue;
            const id = item[idNames[resource]];
            const number =
              resource === 'Invoices'
                ? item.InvoiceNumber
                : resource === 'ManualJournals'
                  ? item.Narration?.split(' ')[0]
                  : item.Reference;
            if (typeof id === 'string' && typeof number === 'string') found.set(number, id);
          }
        }
      }
      return found;
    },

    async create(record) {
      const key = `fairfold-${record.id}`;
      const { number, dated, currency, arriveAs } = record;
      const resource = resourceOf(record.kind, record.settles !== null);
      const idName = idNames[resource];
      if (resource === 'Payments') {
        await checkSettled(record.settles ?? '');
        return make(
          resource,
          idName,
          {
            Invoice: { InvoiceID: record.settles },
            Account: { AccountID: bankOf(record) },
            Date: dated,
            Amount: majorOf(record.amountMinor, currency),
            Reference: number,
          },
          key,
        );
      }
      if (resource === 'ManualJournals') {
        return make(
          resource,
          idName,
          {
            // The number comes first, so it can be found again.
            Narration: `${number} ${record.detail} ${record.partyName}`.trim(),
            Date: dated,
            LineAmountTypes: 'NoTax',
            Status: arriveAs === 'draft' ? 'DRAFT' : 'POSTED',
            JournalLines: record.lines.map((line) => ({
              LineAmount: majorOf(line.amountMinor, currency),
              AccountCode: line.account,
              Description: line.about === '' ? number : line.about,
              Tracking: trackingOf(line),
            })),
          },
          key,
        );
      }
      const common = {
        Contact: { ContactID: record.contactId },
        Date: dated,
        LineAmountTypes: 'NoTax',
        CurrencyCode: currency,
        LineItems: linesOf(record),
      };
      if (resource === 'Invoices') {
        return make(
          resource,
          idName,
          {
            ...common,
            Type: record.kind === 'bill' ? 'ACCPAY' : 'ACCREC',
            InvoiceNumber: number,
            DueDate: record.dueOn ?? dated,
            Status: arriveAs === 'draft' ? 'DRAFT' : 'AUTHORISED',
          },
          key,
        );
      }
      return make(
        resource,
        idName,
        {
          ...common,
          Type: record.kind === 'payment' ? 'SPEND' : 'RECEIVE',
          BankAccount: { AccountID: bankOf(record) },
          Reference: number,
          Status: 'AUTHORISED',
        },
        key,
      );
    },

    async check(records) {
      const standings = new Map<string, Standing>();
      const groups = Map.groupBy(records, (held: HeldRecord) =>
        resourceOf(held.kind, held.settles),
      );
      for (const [resource, group] of groups) {
        const ids = group.map((held) => held.externalId);
        const found = new Map(
          (await byId(resource, ids)).map((item) => [item[idNames[resource]], item]),
        );
        for (const id of ids) {
          const item = found.get(id);
          standings.set(
            id,
            item === undefined ? { status: 'missing', paidOn: null } : standingOf(resource, item),
          );
        }
      }
      return standings;
    },
  };
}

/** The record's own page in Xero. */
export function xeroLink(kind: AccountsKind, externalId: string, settles: boolean): string | null {
  const id = encodeURIComponent(externalId);
  switch (resourceOf(kind, settles)) {
    case 'Invoices':
      return kind === 'bill'
        ? `https://go.xero.com/AccountsPayable/View.aspx?InvoiceID=${id}`
        : `https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=${id}`;
    case 'BankTransactions':
      return `https://go.xero.com/Bank/ViewTransaction.aspx?bankTransactionID=${id}`;
    case 'ManualJournals':
      return `https://go.xero.com/Journal/View.aspx?invoiceID=${id}`;
    case 'Payments':
      return null;
  }
}
