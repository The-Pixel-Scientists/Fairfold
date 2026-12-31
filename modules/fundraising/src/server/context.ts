// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Fundraising's handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from the other tools. It reads no other tool's tables:
// supporters, consent and funds come through each tool's own server.

import { searchPattern, searchKey } from '@pixel-scientists/domain/platform';
import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/fundraising';
import type { Currency, FieldProblem } from '@pixel-scientists/domain/platform';

import type {
  FundraisingAuditAction,
  FundraisingMessage,
  fundraisingRefusals,
  Staff,
  SupporterName,
} from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** Dates are read and written as text, `YYYY-MM-DD`, so no time zone touches one. */
type Dated<T, K extends keyof T> = Omit<T, K> & {
  [P in K]: null extends T[P] ? string | null : string;
};

type FundraisingTables = Omit<
  DB,
  | 'fundraising.campaign'
  | 'fundraising.ask'
  | 'fundraising.promise'
  | 'fundraising.promise_date'
  | 'fundraising.legacy'
  | 'fundraising.gift'
  | 'fundraising.declaration'
  | 'fundraising.claim'
  | 'fundraising.claim_line'
  | 'fundraising.small_line'
  | 'fundraising.letter'
  | 'fundraising.payment_source'
  | 'fundraising.payment'
  | 'fundraising.deposit'
> & {
  'fundraising.campaign': Dated<DB['fundraising.campaign'], 'starts_on' | 'ends_on'>;
  'fundraising.ask': Dated<
    DB['fundraising.ask'],
    'stage_since' | 'decision_on' | 'next_on' | 'closed_on'
  >;
  'fundraising.promise': Dated<DB['fundraising.promise'], 'starts_on' | 'ends_on' | 'stopped_on'>;
  'fundraising.promise_date': Dated<DB['fundraising.promise_date'], 'due_on'>;
  'fundraising.legacy': Dated<DB['fundraising.legacy'], 'told_on' | 'expected_on' | 'closed_on'>;
  'fundraising.gift': Dated<DB['fundraising.gift'], 'received_on' | 'given_back_on'>;
  'fundraising.payment_source': Dated<DB['fundraising.payment_source'], 'start_on'>;
  'fundraising.payment': Dated<DB['fundraising.payment'], 'taken_on'>;
  'fundraising.deposit': Dated<DB['fundraising.deposit'], 'arrived_on'>;
  'fundraising.declaration': Dated<
    DB['fundraising.declaration'],
    'given_on' | 'from_on' | 'confirmed_on' | 'ended_on' | 'keep_until'
  >;
  'fundraising.claim': Dated<DB['fundraising.claim'], 'to_on' | 'sent_on' | 'settled_on'>;
  'fundraising.claim_line': Dated<DB['fundraising.claim_line'], 'given_on' | 'keep_until'>;
  'fundraising.small_line': Dated<DB['fundraising.small_line'], 'given_on'>;
  'fundraising.letter': Dated<DB['fundraising.letter'], 'sent_on'>;
  'app.tenant': {
    id: string;
    name: string;
    base_currency: string;
    award_currencies: string[];
    fiscal_year_start_month: number;
    timezone: string;
  };
};

/** The transaction typed to the fundraising tables. */
export function fundraisingDb(tx: Tx) {
  return tx.$extendTables<FundraisingTables>();
}

export type FundraisingDb = ReturnType<typeof fundraisingDb>;

/** What a handler reads from the request context. */
export interface FundraisingContext {
  readonly audit: {
    record(event: {
      readonly action: FundraisingAuditAction;
      readonly entityId: string;
      /** The supporter the event is about, where the row itself does not say. */
      readonly subjectPartyId?: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
  };
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<string> };
  readonly requestId: string;
}

/** A supporter who is a person, or someone at one that is an organisation. */
export interface ContactPerson {
  readonly id: string;
  readonly name: string;
  /** Whether a letter about their own gift can be emailed to them. */
  readonly canEmail: boolean;
}

/** What someone has agreed to, one row for each purpose and channel they were asked about. */
export interface ConsentState {
  readonly personId: string;
  readonly purpose: string;
  readonly channel: 'email' | 'sms' | 'phone' | 'post';
  readonly allowed: boolean;
}

/** What the platform passes in. */
export interface FundraisingDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** The people and organisations among `ids`, through the party module's own server. */
  readonly supporters: (
    tx: Tx,
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, SupporterName>>;
  /** First names, for the start of a letter. */
  readonly greetings: (
    tx: Tx,
    personIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string>>;
  /** The people and organisations whose name holds what someone searched for. */
  readonly search: (tx: Tx, words: string) => Promise<readonly string[]>;
  /** The one person or organisation each email address or name belongs to, in lower case. */
  readonly byEmail: (tx: Tx, emails: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  readonly byName: (
    tx: Tx,
    names: readonly string[],
  ) => Promise<ReadonlyMap<string, readonly string[]>>;
  readonly mayAddPeople: (context: FundraisingContext) => boolean;
  /** Adds a person to the shared record and answers with their id. */
  readonly addPerson: (
    tx: Tx,
    context: FundraisingContext,
    person: { readonly firstName: string; readonly lastName: string; readonly email: string },
  ) => Promise<string>;
  /** Who to write to about each supporter: themselves, or the contacts there. */
  readonly people: (
    tx: Tx,
    supporterIds: readonly string[],
  ) => Promise<ReadonlyMap<string, readonly ContactPerson[]>>;
  /** Puts a thank-you in the queue; the worker sends it once the request has committed. */
  readonly queueLetter: (tx: Tx, context: FundraisingContext, letterId: string) => Promise<void>;
  /** The organisation's consent purposes, archived ones included. */
  readonly purposes: (
    tx: Tx,
  ) => Promise<
    readonly { readonly key: string; readonly label: string; readonly archived: boolean }[]
  >;
  readonly consents: (
    tx: Tx,
    personIds: readonly string[],
    purposes: readonly string[],
  ) => Promise<readonly ConsentState[]>;
  /** Members' names by membership id. */
  readonly memberNames: (
    tx: Tx,
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** The active members who can see Fundraising. */
  readonly staff: (tx: Tx) => Promise<readonly string[]>;
  /** The organisation's funds by name, closed ones included; none where Fund Accounting is off. */
  readonly funds: (
    tx: Tx,
  ) => Promise<readonly { readonly id: string; readonly name: string; readonly open: boolean }[]>;
  /** Whether a sum that reached the bank is in the accounts package, or on its way there. */
  readonly sentToAccounts: (tx: Tx, sumId: string) => Promise<boolean>;
  /** Today, `YYYY-MM-DD`, in the tenant's time zone. */
  readonly today: (tx: Tx) => Promise<string>;
  /** The day, in the tenant's time zone, that each of some moments falls on. */
  readonly dayOf: (tx: Tx) => Promise<(at: Date) => string>;
  /** Seals a payment service's key for one connection; absent where the server can keep none. */
  readonly sealKey?: (
    place: { readonly tenantId: string; readonly sourceId: string },
    secret: string,
  ) => { readonly sealed: Buffer; readonly keyVersion: number };
  /** Whether anyone can sign in, as on the hosted demo. Nobody's real account may be connected there. */
  readonly demo: boolean;
  /** Asks the worker to read a payment service, once the request has committed. */
  readonly queueRead: (tx: Tx, context: FundraisingContext, sourceId: string) => Promise<void>;
  readonly newId: () => string;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: FundraisingContext;
  readonly input: I;
}

/** The organisation's name, currencies and financial year. */
export interface Tenant {
  readonly name: string;
  readonly base: Currency;
  readonly currencies: readonly string[];
  readonly startMonth: number;
}

/** The currencies an organisation uses, which the worker may read too. */
export async function readCurrencies(tx: Tx): Promise<readonly string[]> {
  const row = await fundraisingDb(tx)
    .selectFrom('app.tenant')
    .select(['base_currency', 'award_currencies'])
    .executeTakeFirstOrThrow();
  return [...new Set([row.base_currency, ...row.award_currencies])];
}

/** The organisation's name, which the worker may read too. */
export async function readName(tx: Tx): Promise<string> {
  const { name } = await fundraisingDb(tx)
    .selectFrom('app.tenant')
    .select('name')
    .executeTakeFirstOrThrow();
  return name;
}

export async function readTenant(tx: Tx): Promise<Tenant> {
  const row = await fundraisingDb(tx)
    .selectFrom('app.tenant')
    .select(['name', 'base_currency', 'award_currencies', 'fiscal_year_start_month'])
    .where('id', '=', (eb) => eb.fn<string>('app.current_tenant_id', []))
    .executeTakeFirstOrThrow();
  return {
    name: row.name,
    base: row.base_currency as Currency,
    currencies: [...new Set([row.base_currency, ...row.award_currencies])],
    startMonth: row.fiscal_year_start_month,
  };
}

export const iso = (time: Date): string => time.toISOString();
export const isoOrNull = (time: Date | null): string | null =>
  time === null ? null : time.toISOString();

/** The ids that are there, once each. */
export const present = (ids: readonly (string | null | undefined)[]): string[] => [
  ...new Set(ids.filter((id) => typeof id === 'string')),
];

/** Holds back anyone else doing the same in this organisation until this request is done. */
export async function oneAtATime(tx: Tx, doing: string): Promise<void> {
  await tx
    .selectNoFrom((eb) =>
      eb
        .fn('pg_advisory_xact_lock', [
          eb.fn('hashtextextended', [
            eb.fn('concat', [
              eb.cast(eb.fn('app.current_tenant_id', []), 'text'),
              eb.cast(eb.val(`:fundraising.${doing}`), 'text'),
            ]),
            eb.cast(eb.val(0), 'bigint'),
          ]),
        ])
        .as('locked'),
    )
    .execute();
}

/** Whether a party is erased, as the database's own guards ask it. */
export async function isErased(tx: Tx, partyId: string): Promise<boolean> {
  const { erased } = await tx
    .selectNoFrom((eb) =>
      eb
        .fn<boolean>('party.is_erased', [
          eb.fn<string>('app.current_tenant_id', []),
          eb.cast<string>(eb.val(partyId), 'uuid'),
        ])
        .as('erased'),
    )
    .executeTakeFirstOrThrow();
  return erased;
}

/** The name of a database refusal: its constraint, where the error carries one. */
export function constraintOf(error: unknown): string | undefined {
  const { constraint } = error as { constraint?: unknown };
  return typeof constraint === 'string' ? constraint : undefined;
}

/** A problem with one field of the request's body. */
export function fieldProblem(deps: FundraisingDependencies) {
  return (name: string, message: FundraisingMessage): Error =>
    deps.refuse(400, message, [{ field: `body.${name}`, message }]);
}

/** Which refusal each of the database's own checks is, for a write that meets one. */
const refusals: Readonly<Record<string, keyof typeof fundraisingRefusals>> = {
  campaign_name_once: 'campaignNameTaken',
  campaign_one_level: 'campaignLevels',
  claim_is_sent: 'claimSent',
  claim_one_draft: 'claimOneDraft',
  claim_number_once: 'claimOneDraft',
  claim_line_once: 'claimOneDraft',
  gift_is_voided: 'giftVoided',
  gift_is_claimed: 'giftClaimed',
  declaration_gift_once: 'declarationOnce',
  payment_source_name_once: 'sourceNameTaken',
  payment_gift_once: 'paymentGiftTaken',
  payment_source_ended_fixed: 'sourceEnded',
};

/** Whether party.refuse_erased_party() refused it: nobody writes about someone who was erased. */
const refusedAsErased = (error: unknown): boolean => {
  const { code, message } = error as { code?: unknown; message?: unknown };
  return code === '55000' && message === "An erased party's data never changes.";
};

/** Runs a write, and answers a rule the database refused it by in the words for it. */
export function refusing(deps: FundraisingDependencies, words: typeof fundraisingRefusals) {
  return async function refused<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      const refusal = refusedAsErased(error) ? 'erased' : refusals[constraintOf(error) ?? ''];
      throw refusal === undefined ? error : deps.refuse(409, words[refusal]);
    }
  };
}

/** A value as text to compare: the database answers with a bigint as text, and '' says no more than null. */
const comparable = (value: unknown): string =>
  JSON.stringify(typeof value === 'number' ? String(value) : value === '' ? null : (value ?? null));

/**
 * The columns of `after` that differ from `before`, to write and no others: the
 * database refuses a write that names a column about someone who was erased,
 * even where its value stays as it was.
 */
export const onlyChanged = <T extends object>(
  before: Readonly<Record<string, unknown>>,
  after: T,
): Partial<T> =>
  Object.fromEntries(
    Object.entries(after).filter(
      ([column, value]) => comparable(before[column]) !== comparable(value),
    ),
  ) as Partial<T>;

/** The changed fields of `after`, by column, for an audit event. A field in `unkept` is named alone. */
export function changesBetween(
  table: string,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  unkept: readonly string[] = [],
): Record<string, { before?: unknown; after?: unknown }> {
  const changes: Record<string, { before?: unknown; after?: unknown }> = {};
  for (const [column, value] of Object.entries(after)) {
    if (comparable(before[column]) === comparable(value)) continue;
    changes[`${table}.${column}`] = unkept.includes(column)
      ? {}
      : { before: before[column] ?? null, after: value };
  }
  return changes;
}

/** One page of rows, and the page it is: the last one, for a page past the end. */
export function pageOf<T>(rows: readonly T[], page: number, size: number) {
  const shown = shownPage(rows.length, page, size);
  return { rows: rows.slice((shown - 1) * size, shown * size), page: shown };
}

export const shownPage = (total: number, page: number, size: number): number =>
  Math.min(page, Math.max(1, Math.ceil(total / size)));

/** Whether any of a record's words holds what someone searched for. */
export const matches = (q: string, ...words: readonly (string | null | undefined)[]): boolean =>
  words.some(
    (word) => word !== null && word !== undefined && searchKey(word).includes(searchKey(q)),
  );

/** What someone searched for, as a pattern for the database. */
export const pattern = (q: string): string => searchPattern(q);

export const staffOf = (names: ReadonlyMap<string, string | null>, id: string): Staff => ({
  membershipId: id,
  name: names.get(id) ?? null,
});

/** A supporter by id. One the shared record no longer holds, such as after an erasure, has no name. */
export const supporterOf = (names: ReadonlyMap<string, SupporterName>, id: string): SupporterName =>
  names.get(id) ?? { id, name: '', kind: 'person' };
