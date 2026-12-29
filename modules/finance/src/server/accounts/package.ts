// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Fairfold asks of an accounts package (ADR 0073). Each package has
// an adapter that answers this and nothing else, so adding one changes no
// rule about what is sent or when. An adapter never decides anything: it
// is handed a record a member chose to send, and says what the package
// made of it.

import type {
  AccountsKind,
  AccountsPackageKey,
  AccountsProblem,
  ArriveAs,
  LedgerStatus,
} from '../../contracts/index.ts';
import type { CodedLine } from '../../contracts/accounts-kept.ts';
import type { PackageItem } from './coding.ts';

/**
 * The package said no, or could not be asked. `stops` says the link itself
 * is at fault, so nothing else will get through until someone puts it
 * right. `later` says the same request may work after a wait.
 */
export class AccountsFailure extends Error {
  readonly problem: AccountsProblem;
  readonly detail: string | null;
  readonly then: 'refused' | 'stops' | 'later';
  readonly waitSeconds: number;

  constructor(
    problem: AccountsProblem,
    then: 'refused' | 'stops' | 'later',
    { detail = null, waitSeconds = 0 }: { detail?: string | null; waitSeconds?: number } = {},
  ) {
    super(`The accounts package answered ${problem}.`);
    this.name = 'AccountsFailure';
    this.problem = problem;
    this.detail = detail;
    this.then = then;
    this.waitSeconds = waitSeconds;
  }
}

/**
 * A record to make in the package.
 *
 * `award` and `income_even` are journals: every line is a debit above
 * nothing or a credit below it, none is the bank's, and they add up to
 * nothing. On any other kind the lines that are not the bank's add up to
 * `amountMinor`. On `income` (money in at the bank) and `income_back`
 * (money out of it) some of them are below nothing, such as a fee kept back
 * from what came in.
 */
export interface OutgoingRecord {
  /** The same each time it is tried, so the package can tell a repeat. */
  readonly id: string;
  readonly kind: AccountsKind;
  readonly number: string;
  readonly dated: string;
  readonly dueOn: string | null;
  readonly amountMinor: number;
  readonly currency: string;
  readonly down: boolean;
  readonly detail: string;
  readonly partyName: string;
  /** The package's own contact; null on a journal and a settlement, which name none. For income it is a payment service, HMRC or the name donors go by. */
  readonly contactId: string | null;
  readonly lines: readonly CodedLine[];
  /** The package's id for the bill or invoice this settles. */
  readonly settles: string | null;
  readonly arriveAs: ArriveAs;
}

/** A record the package holds, enough to ask about it again. */
export interface HeldRecord {
  readonly kind: AccountsKind;
  readonly externalId: string;
  /** Whether it was a payment against a bill or an invoice. */
  readonly settles: boolean;
}

export interface Standing {
  readonly status: LedgerStatus;
  readonly paidOn: string | null;
}

export interface AccountsClient {
  /** Whose accounts these are. */
  organisation(): Promise<{ readonly name: string; readonly currency: string }>;
  /** Every account, bank account, category and option a record may be coded to. */
  items(): Promise<readonly PackageItem[]>;
  /** The package's id for this payee, found by Fairfold's id or its name, or made. Whoever income is from has no id, and goes by the name alone. */
  contact(party: { readonly id: string | null; readonly name: string }): Promise<string>;
  /** The package's ids, by number, of those records it holds already. */
  find(
    records: readonly Pick<OutgoingRecord, 'kind' | 'number' | 'settles'>[],
  ): Promise<ReadonlyMap<string, string>>;
  /** Makes the record and answers with the package's id for it. */
  create(record: OutgoingRecord): Promise<string>;
  /** Where each record stands, by its external id. One the package no longer has is `missing`. */
  check(records: readonly HeldRecord[]): Promise<ReadonlyMap<string, Standing>>;
}

export interface PackageCredentials {
  readonly accountName: string;
  readonly secret: string;
}

/** Opens a package with the credentials kept for it. */
export type OpenPackage = (
  key: AccountsPackageKey,
  credentials: PackageCredentials | null,
) => AccountsClient;

/** Words cut to a number of characters, never through the middle of one. */
export const cutTo = (words: string, most: number): string =>
  Array.from(words).slice(0, most).join('').trim();

/** The package's own words, cut to what is kept and shown. */
export function plainDetail(words: string): string | null {
  const text = words.replace(/[\p{Cc}\p{Cf}\u2028\u2029\s]+/gu, ' ').trim();
  const kept = cutTo(text, 400);
  return kept === '' ? null : kept;
}
