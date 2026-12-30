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

import type { CodedLine } from '../../contracts/accounts-kept.ts';
import { isJournalKind, type AccountsKind, type LedgerStatus } from '../../contracts/index.ts';
import {
  xeroAnswerSchema,
  xeroErrorSchema,
  xeroTokenSchema,
  type XeroAnswer,
  type XeroItem,
} from '../../contracts/xero.ts';
import { ask, basic, bodyOf, checkBusy, CODE, inChunks, majorOf, nameOf } from './calls.ts';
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
  if (isJournalKind(kind)) return 'ManualJournals';
  if (kind === 'bill' || kind === 'owed') return 'Invoices';
  return 'BankTransactions';
}

/** Accounts Xero posts to itself, which refuse a line. Its others, such as VAT and rounding, take one. */
const OWN_ACCOUNTS = new Set([
  'BANKCURRENCYGAIN',
  'CREDITORS',
  'DEBTORS',
  'REALISEDCURRENCYGAIN',
  'TRACKINGTRANSFERS',
  'UNPAIDEXPCLM',
  'UNREALISEDCURRENCYGAIN',
  'WAGEPAYABLES',
]);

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

/** Whether a tracking category or option is in use, and not put away. */
const isActive = ({ Status: status }: { readonly Status?: string | null | undefined }): boolean =>
  (status ?? 'ACTIVE') === 'ACTIVE';

const quoted = (value: string) => `"${value.replaceAll('\\', '').replaceAll('"', '\\"')}"`;

/** A tracking option in use in Xero, as a line names it. */
interface Tracking {
  readonly TrackingCategoryID: string;
  readonly Name: string;
  readonly TrackingOptionID: string;
  readonly Option: string;
}

/**
 * Xero posts a line without an option it does not know, and for a bill or a
 * bank entry says nothing of it. So a record with one that is gone is not sent.
 */
const trackingOf = (line: CodedLine, inUse: ReadonlyMap<string, Tracking>): Tracking[] =>
  line.options.map((option) => {
    const found = inUse.get(option.id);
    if (found === undefined) {
      throw new AccountsFailure('refused', 'refused', {
        detail: `Xero no longer has ${cutTo(option.name, 100)} in ${cutTo(option.category, 100)}, and would leave it out. Read the accounts again and choose another option first.`,
      });
    }
    return found;
  });

export interface XeroOptions {
  readonly credentials: Pick<PackageCredentials, 'accountName' | 'secret'>;
  /** The outbound dispatcher's fetch. */
  readonly fetch: typeof fetch;
}

export function xeroClient({ credentials, fetch }: XeroOptions): AccountsClient {
  let token: string | undefined;

  async function signIn(): Promise<string> {
    if (token !== undefined) return token;
    const { accountName, secret } = credentials;
    const response = await ask(fetch, TOKEN_URL, {
      method: 'POST',
      headers: {
        authorization: basic(accountName, secret),
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: new URLSearchParams({ grant_type: 'client_credentials', scope: SCOPES }).toString(),
    });
    checkBusy(response);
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
  ): Promise<XeroAnswer> {
    const url = new URL(path, API);
    for (const [name, value] of Object.entries(options.query ?? {})) {
      url.searchParams.set(name, value);
    }
    const once = async () =>
      ask(fetch, url.href, {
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
    checkBusy(response);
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

  /** The list an answer holds under a name. */
  async function read<Name extends keyof XeroAnswer>(
    path: string,
    name: Name,
    query?: Record<string, string>,
  ): Promise<NonNullable<XeroAnswer[Name]> | []> {
    const body = await call('GET', path, query === undefined ? {} : { query });
    return body[name] ?? [];
  }

  async function make(
    resource: Resource | 'Contacts',
    idName: (typeof idNames)[Resource] | 'ContactID',
    body: object,
    /** Tells a repeat of the same request from a new one. */
    key?: string,
  ): Promise<string> {
    const answered = await call('PUT', resource, {
      body: { [resource]: [body] },
      ...(key === undefined ? {} : { key }),
    });
    const [made] = answered[resource] ?? [];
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
      found.push(...(await read(resource, resource, query)));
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

  let inUse: Promise<ReadonlyMap<string, Tracking>> | undefined;
  /** The options in use now, by their ids and under the names they have now. Read once, and only for a record with any. */
  const trackingFor = async ({ lines }: OutgoingRecord): Promise<ReadonlyMap<string, Tracking>> => {
    if (lines.every((line) => line.options.length === 0)) return new Map();
    return (inUse ??= read('TrackingCategories', 'TrackingCategories').then(
      (categories) =>
        new Map(
          categories.filter(isActive).flatMap((category) =>
            (category.Options ?? []).filter(isActive).map((option): [string, Tracking] => [
              option.TrackingOptionID,
              {
                TrackingCategoryID: category.TrackingCategoryID,
                Name: category.Name,
                TrackingOptionID: option.TrackingOptionID,
                Option: option.Name,
              },
            ]),
          ),
        ),
    ));
  };

  function linesOf(record: OutgoingRecord, tracking: ReadonlyMap<string, Tracking>) {
    return record.lines
      .filter((line) => !line.bank)
      .map((line) => ({
        Description: line.about === '' ? record.number : line.about,
        Quantity: 1,
        UnitAmount: majorOf(line.amountMinor, record.currency),
        AccountCode: line.account,
        Tracking: trackingOf(line, tracking),
      }));
  }

  const bankOf = (record: OutgoingRecord): string => {
    const bank = record.lines.find((line) => line.bank)?.account ?? '';
    if (bank === '') throw new AccountsFailure('no_bank', 'refused');
    return bank;
  };

  return {
    async organisation() {
      const [found] = await read('Organisation', 'Organisations');
      if (found === undefined) throw new AccountsFailure('not_allowed', 'stops');
      return { name: nameOf(found.Name), currency: found.BaseCurrency };
    },

    async items() {
      const accounts = await read('Accounts', 'Accounts', {
        where: 'Status=="ACTIVE"',
      });
      const categories = await read('TrackingCategories', 'TrackingCategories');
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
      for (const { TrackingCategoryID: id, Name: name, Options } of categories.filter(isActive)) {
        items.push({ kind: 'category', id, parentId: null, name: nameOf(name) || id, class: null });
        for (const option of (Options ?? []).filter(isActive)) {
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

    // Xero keeps one contact for someone, whichever way the money goes.
    contactSide: (kind, settles) => (isJournalKind(kind) || settles ? null : 'payee'),

    async contact({ id, name }) {
      const known = nameOf(name);
      if (known === '') {
        throw new AccountsFailure('refused', 'refused', { detail: 'The payee has no name.' });
      }
      const numbered = id === null ? [] : [`ContactNumber==${quoted(id)}`];
      for (const where of [...numbered, `Name==${quoted(known)}`]) {
        const [found] = await read('Contacts', 'Contacts', { where });
        if (typeof found?.ContactID === 'string') return found.ContactID;
      }
      return id === null
        ? make('Contacts', 'ContactID', { Name: known })
        : make('Contacts', 'ContactID', { Name: known, ContactNumber: id }, `fairfold-${id}`);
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
          for (const item of await read(resource, resource, query)) {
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
      const tracking = await trackingFor(record);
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
              Tracking: trackingOf(line, tracking),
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
        LineItems: linesOf(record, tracking),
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
          Type: record.kind === 'payment' || record.kind === 'income_back' ? 'SPEND' : 'RECEIVE',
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
