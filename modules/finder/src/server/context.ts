// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the finder handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request, the platform and the tools beside it.

import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/finder';
import { currencyOf, searchPattern } from '@pixel-scientists/domain/platform';
import type { FieldProblem, Money } from '@pixel-scientists/domain/platform';
import type { ApprovalRequestDetail, Governed } from '@pixel-scientists/domain/workflow';

import type { FinderAuditAction, FinderMessage } from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

type PlatformTables = {
  /** The file columns a link is checked against and a file is shown by (ADR 0030). */
  'app.file': {
    id: string;
    name: string;
    content_type: string;
    size_bytes: string;
    created_by: string;
    created_at: Date;
    scan_state: string;
    linked_at: Date | null;
    erased_at: Date | null;
    job_output: boolean;
  };
  /** The approval tables, read through finder.bid_approval alone (ADR 0038). */
  'app.approval_request': {
    id: string;
    status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
    requested_by: string;
    requested_at: Date;
    required_approvals: number;
    closed_at: Date | null;
  };
  'app.approval_decision': {
    request_id: string;
    decided_by: string;
    outcome: 'approve' | 'reject';
  };
  'app.workflow_definition': { id: string; key: string };
};

type Tables = Pick<DB, keyof DB> & PlatformTables;

/** The transaction typed to the finder tables and what they link. */
export function finderDb(tx: Tx) {
  return tx.$extendTables<Tables>();
}

export type FinderDb = ReturnType<typeof finderDb>;

type RejectionReason =
  'incorrect_details' | 'missing_evidence' | 'outside_policy' | 'duplicate' | 'other';

/** What a handler reads from the request context. */
export interface FinderContext {
  readonly audit: {
    record(event: {
      /** The second is party's own, for somebody added to the shared record from here. */
      readonly action: FinderAuditAction | 'party.person.created';
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
      readonly subjectPartyId?: string;
    }): Promise<void>;
  };
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<string> };
  /** The platform's approval service, bound to this request (ADR 0038). */
  readonly workflow: {
    request(input: { definitionKey: string; stepId: string; governed?: Governed }): Promise<string>;
    decide(
      requestId: string,
      decision:
        | { readonly outcome: 'approve' }
        | { readonly outcome: 'reject'; readonly reasonCode: RejectionReason },
    ): Promise<ApprovalRequestDetail>;
    withdraw(
      requestId: string,
      reasonCode: 'no_longer_needed' | 'made_in_error' | 'changes_needed',
    ): Promise<ApprovalRequestDetail>;
  };
}

/** A person as the shared record names them. */
export interface PersonLabel {
  /** Null for a person with no name on record, as an erased one has none. */
  readonly name: string | null;
  /** False once the record is merged into another or erased. */
  readonly current: boolean;
}

export interface NewPerson {
  readonly givenName: string;
  readonly familyName: string;
  readonly email: string;
}

/** A funder open data says has paid for work like what was asked about. */
export interface FoundFunder {
  readonly funderId: string;
  readonly name: string;
  readonly grants: number;
  readonly averageMinor: number;
  readonly lastAwardedOn: string;
}

/** What the platform passes in. */
export interface FinderDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** Names by person id from the shared record. An id with no person is left out. */
  readonly people: (
    tx: Tx,
    personIds: readonly string[],
  ) => Promise<ReadonlyMap<string, PersonLabel>>;
  /** Adds somebody to the shared record; null when that address is on record already. */
  readonly addPerson: (tx: Tx, person: NewPerson, membershipId: string) => Promise<string | null>;
  /** Names of organisations in the shared record. An id with no organisation is left out. */
  readonly organisations: (
    tx: Tx,
    organisationIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string>>;
  /** Members' names by membership id; null for one with no name on record. */
  readonly members: (
    tx: Tx,
    membershipIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** The members who may look after a bid or a funder. */
  readonly owners: (tx: Tx) => Promise<readonly string[]>;
  /** Today's date, `YYYY-MM-DD`, in the tenant's time zone. */
  readonly today: (tx: Tx) => Promise<string>;
  /** The tenant's own currency, and the month, 1 to 12, its financial year starts in. */
  readonly books: (tx: Tx) => Promise<{ readonly currency: string; readonly yearStart: number }>;
  /** Turns money into the tenant's own currency, by the rate in use today. */
  readonly converter: (tx: Tx) => Promise<{
    readonly base: string;
    /** Null where the currency has no rate, which `missing` then names. */
    toBase(money: Money): Money | null;
    readonly missing: readonly string[];
  }>;
  /** The Funding Map's open data, or null where that tool is off. */
  readonly openData: (tx: Tx) => Promise<{
    suggest(about: {
      readonly words: readonly string[];
      readonly places: readonly string[];
      readonly since: string;
      readonly currency: string;
      readonly limit: number;
    }): Promise<readonly FoundFunder[]>;
    known(funderId: string): Promise<boolean>;
  } | null>;
  /** What the Organisation Profile says of the organisation, or null where that is off or empty. */
  readonly profile: (
    tx: Tx,
  ) => Promise<readonly { readonly label: string; readonly text: string }[] | null>;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: FinderContext;
  readonly input: I;
}
export type Reading = Pick<Args<unknown>, 'tx'>;

const UNIQUE_VIOLATION = '23505';

/** The constraint or index a row broke by being there already, or null for any other failure. */
export function takenBy(error: unknown): string | null {
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === UNIQUE_VIOLATION && typeof constraint === 'string' ? constraint : null;
}

export const iso = (time: Date): string => time.toISOString();
export const isoOrNull = (time: Date | null): string | null => (time === null ? null : iso(time));
/** A count or an amount in minor units, which pg reads as text. */
export const num = (value: string | number | bigint | null | undefined): number =>
  Number(value ?? 0);
export const numOrNull = (value: string | number | bigint | null): number | null =>
  value === null ? null : Number(value);
export const blank = (value: string): string | null => (value === '' ? null : value);

/** A problem with one field of the request's body. */
export function fieldProblem(deps: Pick<FinderDependencies, 'refuse'>) {
  return (name: string, message: FinderMessage): Error =>
    deps.refuse(400, message, [{ field: `body.${name}`, message }]);
}

/** The fields that changed, by column, for an audit event: named, with their values only where `kept`. */
export function changesBetween(
  table: string,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  kept: readonly string[] = [],
): Record<string, { before?: unknown; after?: unknown }> {
  const changes: Record<string, { before?: unknown; after?: unknown }> = {};
  for (const [column, value] of Object.entries(after)) {
    if (JSON.stringify(before[column] ?? null) === JSON.stringify(value ?? null)) continue;
    changes[`${table}.${column}`] = kept.includes(column)
      ? { before: before[column] ?? null, after: value }
      : {};
  }
  return changes;
}

/** What long text said before, for a record's own history (ADR 0141): only what changed, and had words. */
export function earlierWords(
  table: string,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  columns: readonly string[],
): Record<string, string> {
  return Object.fromEntries(
    columns.flatMap((column) => {
      const said = before[column];
      return typeof said === 'string' && said !== after[column]
        ? [[`${table}.${column}`, said]]
        : [];
    }),
  );
}

/** When something nobody has saved yet last changed, so that the first save is checked too (ADR 0089). */
export const NEVER = new Date(0);

const DAY_MS = 86_400_000;
/** Whole days from `from` to `to`, below 0 where `to` has passed. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export const containing = (words: string): string => searchPattern(words);

/**
 * Adds up money in the workspace's own currency. An amount in a currency with
 * no rate is left out, and `missingRates` names it, so that a page can say so.
 */
export async function moneyIn(deps: FinderDependencies, tx: Tx) {
  const converter = await deps.converter(tx);
  return {
    currency: converter.base,
    minor: (amount: string | number | bigint | null, currency: string): number => {
      const amountMinor = num(amount);
      if (amountMinor === 0) return 0;
      return converter.toBase({ amountMinor, currency: currencyOf(currency) })?.amountMinor ?? 0;
    },
    missingRates: (): string[] => [...converter.missing],
  };
}
