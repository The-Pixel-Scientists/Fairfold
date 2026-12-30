// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sage Intacct (ADR 0120), over its REST API. The organisation's own app
// signs in with its client id and secret, as a user of one company (OAuth
// client credentials), so there is no refresh token to keep. A token lives
// for one job, in memory.
//
// Everything goes to the general ledger as a journal entry: debits and
// credits that add up, in the journal a member chose. Intacct makes its own
// payments from bills, so a bill for what Fairfold has paid could be paid
// again, and none is sent.
//
// Each entry carries Fairfold's number as its reference and an idempotency
// key made from the record's id, and what went before is looked up by its
// reference first, so a job that is run again makes nothing twice.

import { currencyOf, minorDigitsOf } from '@pixel-scientists/domain/platform';

import type { CodedLine } from '../../contracts/accounts-kept.ts';
import type { LedgerStatus } from '../../contracts/index.ts';
import {
  intacctDimensionsSchema,
  intacctErrorSchema,
  intacctMadeSchema,
  intacctRowsSchema,
  intacctTokenSchema,
  type IntacctRow,
} from '../../contracts/intacct.ts';
import { ask, bodyOf, checkBusy, CODE, ID, inChunks, majorOf, nameOf } from './calls.ts';
import type { PackageItem } from './coding.ts';
import {
  AccountsFailure,
  cutTo,
  plainDetail,
  type AccountsClient,
  type PackageCredentials,
  type Standing,
} from './package.ts';

const API = 'https://api.intacct.com/ia/api/v1';
const ENTRY = 'general-ledger/journal-entry';
/** The headers that say how long to wait, whichever limit was met. */
const WAITS = [
  'retry-after',
  'x-ia-throttle-limit-retry-after',
  'x-ia-minute-rate-limit-retry-after',
  'x-ia-hour-rate-limit-retry-after',
  'x-ia-tenant-throttle-limit-retry-after',
];
const PAGE = 1000;
const LOOKUP_SIZE = 100;
/** The most characters an entry's own description takes. */
const DESCRIPTION = 80;

/** Its own dimensions that a grant or a fund could be. The others name people and things sold. */
const DIMENSIONS = new Set(['department', 'location', 'class', 'project']);
/** Before the name of a dimension the company added. An id here takes no colon. */
const ADDED = { there: 'nsp::', here: 'nsp--' } as const;

/** What is in use, and not put away. */
const ACTIVE = [{ $eq: { status: 'active' } }];

const statuses: Readonly<Record<string, LedgerStatus>> = {
  draft: 'draft',
  declined: 'draft',
  submitted: 'awaiting_approval',
  partiallyApproved: 'awaiting_approval',
  approved: 'approved',
  posted: 'approved',
  reversalPending: 'approved',
  reversed: 'voided',
};

const standingOf = ({ state }: IntacctRow): Standing => ({
  status: statuses[state ?? ''] ?? 'approved',
  paidOn: null,
});

function classOf({ accountType, normalBalance }: IntacctRow): string {
  const debit = normalBalance === 'debit';
  if (accountType === 'incomeStatement') return debit ? 'expense' : 'revenue';
  return debit ? 'asset' : 'liability';
}

/** The dimensions a line carries. Each option's id is its dimension's, then its own key. */
const dimensionsOf = ({ options }: CodedLine) =>
  Object.fromEntries(
    options.map(({ categoryId, id }) => [
      categoryId.replace(ADDED.here, ADDED.there),
      { key: id.slice(categoryId.length + 1) },
    ]),
  );

export interface IntacctOptions {
  readonly credentials: PackageCredentials;
  /** The outbound dispatcher's fetch. */
  readonly fetch: typeof fetch;
}

export function intacctClient({ credentials, fetch }: IntacctOptions): AccountsClient {
  let token: string | undefined;

  async function signIn(): Promise<string> {
    if (token !== undefined) return token;
    const response = await ask(fetch, `${API}/oauth2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        grant_type: 'client_credentials',
        client_id: credentials.accountName,
        client_secret: credentials.secret,
        username: credentials.signInAs,
      }),
    });
    checkBusy(response, WAITS);
    const answered = intacctTokenSchema.safeParse(await bodyOf(response));
    if (response.ok && answered.success) {
      token = answered.data.access_token;
      return token;
    }
    throw new AccountsFailure(response.status === 403 ? 'not_allowed' : 'signed_out', 'stops');
  }

  async function call(
    method: 'GET' | 'POST',
    path: string,
    { body, key }: { body?: object; key?: string } = {},
  ): Promise<unknown> {
    const once = async () =>
      ask(fetch, `${API}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${await signIn()}`,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(key === undefined ? {} : { 'idempotency-key': key }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    let response = await once();
    if (response.status === 401) {
      // A token can run out part way through a long job. One that is new and refused is no good.
      token = undefined;
      response = await once();
    }
    if (response.ok) return bodyOf(response);
    if (response.status === 401) throw new AccountsFailure('signed_out', 'stops');
    if (response.status === 403) throw new AccountsFailure('not_allowed', 'stops');
    checkBusy(response, WAITS);
    const said = intacctErrorSchema.safeParse(await bodyOf(response)).data;
    const error = said?.['ia::result']?.['ia::error'] ?? said?.['ia::error'];
    const details = (error?.details ?? []).flatMap(({ message }) => (message ? [message] : []));
    throw new AccountsFailure('refused', 'refused', {
      detail: plainDetail(details.length > 0 ? details.join(' ') : (error?.message ?? '')),
    });
  }

  /** Every row of an object that meets the filters. */
  async function query(
    object: string,
    fields: readonly string[],
    filters: readonly object[] = [],
  ): Promise<IntacctRow[]> {
    const rows: IntacctRow[] = [];
    let start: number | null | undefined = 1;
    while (typeof start === 'number') {
      const answered = intacctRowsSchema.safeParse(
        await call('POST', '/services/core/query', {
          body: { object, fields, filters, orderBy: [{ key: 'asc' }], start, size: PAGE },
        }),
      );
      if (!answered.success) throw new AccountsFailure('package_failed', 'later');
      rows.push(...answered.data['ia::result']);
      const next: number | null | undefined = answered.data['ia::meta']?.next;
      // An answer that goes nowhere would be asked for again for ever.
      start = typeof next === 'number' && next > start ? next : null;
    }
    return rows;
  }

  /** What it answers, or nothing where this company or this user has no such thing. */
  async function ifAllowed<T>(asked: Promise<T[]>): Promise<T[]> {
    try {
      return await asked;
    } catch (error) {
      if (
        error instanceof AccountsFailure &&
        (error.problem === 'refused' || error.problem === 'not_allowed')
      ) {
        return [];
      }
      throw error;
    }
  }

  /** The accounts a line may go to, those of a bank account apart. */
  async function ledgerAccounts(): Promise<PackageItem[]> {
    const rows = await query(
      'general-ledger/account',
      ['key', 'id', 'name', 'accountType', 'normalBalance', 'disallowDirectPosting'],
      ACTIVE,
    );
    const open = rows.flatMap((row) =>
      typeof row.id === 'string' && CODE.test(row.id) && row.disallowDirectPosting !== true
        ? [{ ...row, id: row.id }]
        : [],
    );
    const ofBanks = new Set<string>();
    for (const object of ['cash-management/checking-account', 'cash-management/savings-account']) {
      for (const row of await ifAllowed(
        query(object, ['key', 'accounting.glAccount.id'], ACTIVE),
      )) {
        ofBanks.add(row['accounting.glAccount.id'] ?? '');
      }
    }
    const itemOf = (row: (typeof open)[number], kind: 'account' | 'bank'): PackageItem => ({
      kind,
      id: row.id,
      parentId: null,
      name: nameOf(row.name ?? '') || row.id,
      class: kind === 'bank' ? 'bank' : classOf(row),
    });
    const banks = open.filter(({ id }) => ofBanks.has(id));
    return [
      ...open.filter(({ id }) => !ofBanks.has(id)).map((row) => itemOf(row, 'account')),
      // Where it names none that an entry may go to, any asset may be the one.
      ...(banks.length > 0 ? banks : open.filter((row) => classOf(row) === 'asset')).map((row) =>
        itemOf(row, 'bank'),
      ),
    ];
  }

  async function journals(): Promise<PackageItem[]> {
    const rows = await query(
      'general-ledger/journal',
      ['key', 'id', 'name', 'disallowDirectPosting'],
      ACTIVE,
    );
    return rows.flatMap(({ id, name, disallowDirectPosting }) =>
      typeof id === 'string' && CODE.test(id) && disallowDirectPosting !== true
        ? [{ kind: 'journal', id, parentId: null, name: nameOf(name ?? '') || id, class: null }]
        : [],
    );
  }

  /** The dimensions the general ledger uses, each with its values. */
  async function dimensions(): Promise<PackageItem[]> {
    const answered = intacctDimensionsSchema.safeParse(
      await call('GET', '/services/company-config/dimensions/list'),
    );
    if (!answered.success) throw new AccountsFailure('package_failed', 'later');
    const items: PackageItem[] = [];
    for (const dimension of answered.data['ia::result']) {
      const object = /^\/objects\/([a-z-]+\/[A-Za-z0-9_:-]{1,80})$/.exec(
        dimension.dimensionEndpoint ?? '',
      )?.[1];
      const name = object?.split('/')[1] ?? '';
      const added = dimension.isUserDefinedDimension === true;
      const id = name.replace(ADDED.there, ADDED.here);
      if (object === undefined || dimension.isEnabledInGL !== true || !ID.test(id)) continue;
      if (added ? !name.startsWith(ADDED.there) : !DIMENSIONS.has(name)) continue;
      const values = await ifAllowed(query(object, ['key', 'id', 'name'], added ? [] : ACTIVE));
      const label = nameOf(dimension.termName ?? dimension.dimensionLabel ?? '') || id;
      items.push({ kind: 'category', id, parentId: null, name: label, class: null });
      for (const value of values) {
        const optionId = `${id}-${value.key ?? ''}`;
        if (!value.key || !ID.test(optionId)) continue;
        const code = value.id ?? '';
        items.push({
          kind: 'option',
          id: optionId,
          parentId: id,
          name: nameOf(value.name ?? '') || code || optionId,
          class: null,
          code: CODE.test(code) ? code : null,
        });
      }
    }
    return items;
  }

  return {
    // No answer names the company or its currency, so it goes by its id and the currency entered.
    organisation: async () => {
      await signIn();
      const company = credentials.signInAs?.split('|')[0]?.split('@').at(-1) ?? '';
      return { name: nameOf(company), currency: null };
    },

    items: async () => [
      ...(await ledgerAccounts()),
      ...(await journals()),
      ...(await dimensions()),
    ],

    // An entry names nobody but in its words.
    contactSide: () => null,
    contact: () => Promise.reject(new Error('A journal entry has no contact.')),

    async find(records) {
      const found = new Map<string, string>();
      for (const some of inChunks(records, LOOKUP_SIZE)) {
        const rows = await query(
          ENTRY,
          ['key', 'referenceNumber', 'state'],
          [{ $in: { referenceNumber: some.map((record) => record.number) } }],
        );
        for (const row of rows) {
          if (standingOf(row).status === 'voided' || !row.key || !row.referenceNumber) continue;
          found.set(row.referenceNumber, row.key);
        }
      }
      return found;
    },

    async create(record) {
      const { number, detail, partyName, currency, arriveAs, journalId } = record;
      if (journalId === null) throw new AccountsFailure('no_journal', 'refused');
      const digits = minorDigitsOf(currencyOf(currency));
      const answered = intacctMadeSchema.safeParse(
        await call('POST', `/objects/${ENTRY}`, {
          key: `fairfold-${record.id}-${String(record.attempt)}`,
          body: {
            glJournal: { id: journalId },
            postingDate: record.dated,
            referenceNumber: number,
            description: cutTo(`${number} ${detail} ${partyName}`.trim(), DESCRIPTION),
            // It posts an entry that says nothing of this, and asks not to be told to.
            ...(arriveAs === 'draft' ? { state: 'draft' } : {}),
            lines: record.lines.map((line) => ({
              txnType: line.amountMinor < 0 ? 'credit' : 'debit',
              txnAmount: majorOf(Math.abs(line.amountMinor), currency).toFixed(digits),
              glAccount: { id: line.account },
              documentId: number,
              description: cutTo(`${line.about} ${partyName}`.trim() || number, 500),
              dimensions: dimensionsOf(line),
            })),
          },
        }),
      );
      const key = answered.data?.['ia::result'].key;
      if (key === undefined || !ID.test(key)) throw new AccountsFailure('package_failed', 'later');
      return key;
    },

    async check(records) {
      const standings = new Map<string, Standing>();
      for (const some of inChunks(records, LOOKUP_SIZE)) {
        const ids = some.map((held) => held.externalId);
        const rows = await query(ENTRY, ['key', 'state'], [{ $in: { key: ids } }]);
        const byKey = new Map(rows.map((row) => [row.key, row]));
        for (const id of ids) {
          const row = byKey.get(id);
          standings.set(
            id,
            row === undefined ? { status: 'missing', paidOn: null } : standingOf(row),
          );
        }
      }
      return standings;
    },
  };
}
