// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Payments' handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from other modules. Payments reads no other module's
// tables: a payee's name comes through the party module's own server.

import type { FieldProblem } from '@pixel-scientists/domain/platform';
import type { AuditChanges, Generated, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/finance';
import type { ApprovalRequestDetail, Governed } from '@pixel-scientists/domain/workflow';

import type { FinanceAuditAction, FinanceMessage, OwedChoices } from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** The approval tables Payments reads through its own link tables (ADR 0038). */
type ApprovalTables = {
  'app.approval_request': {
    tenant_id: string;
    id: string;
    status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
    requested_by: string;
    required_approvals: number;
  };
  /** Whose each membership is, to name who took a step. */
  'app.membership': {
    tenant_id: string;
    id: string;
    user_id: string;
  };
  'app.approval_decision': {
    tenant_id: string;
    request_id: string;
    decided_by: string;
    outcome: 'approve' | 'reject';
  };
};

/** A run's item as the server adds it: the database copies the rest from the request (migration 0144). */
type RunItem = DB['finance.payment_run_item'];
type FinanceTables = Omit<DB, 'finance.payment_run_item'> & {
  'finance.payment_run_item': Omit<
    RunItem,
    'payee_party_id' | 'amount_minor' | 'currency' | 'bank_account_version_id'
  > & {
    payee_party_id: Generated<string>;
    amount_minor: Generated<string>;
    currency: Generated<string>;
    bank_account_version_id: Generated<string>;
  };
} & ApprovalTables;

/** The transaction typed to the finance tables. */
export function financeDb(tx: Tx) {
  return tx.$extendTables<FinanceTables>();
}

export type FinanceDb = ReturnType<typeof financeDb>;

/** What a handler reads from the request context. */
export interface FinanceContext {
  readonly audit: {
    record(event: {
      readonly action: FinanceAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
      readonly subjectPartyId?: string;
    }): Promise<void>;
    read(entity: {
      readonly action: FinanceAuditAction;
      readonly entityId: string;
      readonly subjectPartyId?: string;
    }): Promise<void>;
  };
  readonly requestId: string;
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<string> };
  /** The platform's approval service, bound to this request (ADR 0038). */
  readonly workflow: {
    request(input: {
      definitionKey: string;
      stepId: string;
      subjectPartyId?: string;
      /** What the organisation's delegated authority is asked about (#329). */
      governed?: Governed;
    }): Promise<string>;
    decide(
      requestId: string,
      decision:
        | { readonly outcome: 'approve' }
        | {
            readonly outcome: 'reject';
            readonly reasonCode:
              'incorrect_details' | 'missing_evidence' | 'outside_policy' | 'duplicate' | 'other';
          },
    ): Promise<ApprovalRequestDetail>;
    withdraw(
      requestId: string,
      reasonCode: 'no_longer_needed' | 'made_in_error' | 'changes_needed',
    ): Promise<ApprovalRequestDetail>;
    /** Whether the member may decide each pending request now, or why not (#1187). */
    standing(requestIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
    /** Which of these members hold a request's delegated authority: all of them where it has none. */
    holdersAmong(requestId: string, membershipIds: readonly string[]): Promise<readonly string[]>;
  };
}

export type SealedColumn =
  'account_name' | 'sort_code' | 'account_number' | 'roll_number' | 'bank_code';

/** Where a sealed value lives, which it is bound to: one that is copied anywhere else fails to open. */
export interface SealedPlace {
  readonly column: SealedColumn;
  readonly versionId: string;
  readonly tenantId: string;
}

/**
 * The platform's cryptography for bank details (ADR 0043). The handlers hold
 * no key: they hand over a value and where it will live, and get back what
 * to store.
 */
export interface BankDetailsVault {
  /** The key version that seals new values, which the row records. */
  readonly current: number;
  seal(place: SealedPlace, value: string): Buffer;
  /** Throws if the value was sealed for another place or under another key version. */
  open(place: SealedPlace, sealed: Buffer, keyVersion: number): string;
  /** The same for the same account in one tenant, and never the same across tenants. */
  fingerprint(
    tenantId: string,
    account: {
      readonly sortCode: string;
      readonly accountNumber: string;
      readonly rollNumber: string;
    },
  ): Buffer;
}

/** Where a request came from: the tool, what for, and its id there. */
export interface PaymentSource {
  readonly module: string;
  readonly kind: string;
  readonly id: string;
}

/** A grant's id and finance reference, as the grant tool tells it. */
export interface LedgerGrant {
  readonly grantId: string;
  readonly reference: string | null;
}

/** An instalment still to pay, as the grant tool tells it. */
export interface LedgerCommitment extends LedgerGrant {
  readonly source: PaymentSource;
  readonly payeeId: string;
  readonly dueOn: string;
  readonly amountMinor: number;
  /** The grant's currency, an ISO 4217 code such as GBP. */
  readonly currency: string;
  readonly basis: 'liability' | 'contingent';
  /** Whether its grant is over, so that it is owed only while a request to pay it is live (#1132). */
  readonly over: boolean;
}

/** Money paid back on a grant (issue 207), which the export of payments made shows as a negative line. */
export interface LedgerRepayment extends LedgerGrant {
  readonly repaymentId: string;
  readonly payeeId: string;
  readonly receivedOn: string;
  readonly amountMinor: number;
  /** The grant's currency, an ISO 4217 code such as GBP. */
  readonly currency: string;
  readonly repaymentReference: string | null;
}

/** What the tools that ask for payments tell the ledger export (issue 206), through the platform. */
export interface LedgerSources {
  /** The grant of each source that is a grant's instalment, by source id. */
  grantsOf(tx: Tx, sources: readonly PaymentSource[]): Promise<ReadonlyMap<string, LedgerGrant>>;
  /** The ids of the sources that are of a grant whose offer has since been withdrawn (#1129). */
  withdrawn(tx: Tx, sources: readonly PaymentSource[]): Promise<ReadonlySet<string>>;
  /** Instalments not yet paid, due between two dates, soonest first, at most `limit`. */
  commitments(
    tx: Tx,
    from: string,
    to: string,
    limit: number,
  ): Promise<readonly LedgerCommitment[]>;
  /** Money paid back between two dates, earliest first, at most `limit`. */
  repayments(tx: Tx, from: string, to: string, limit: number): Promise<readonly LedgerRepayment[]>;
}

/** A grant that money is owed back from, as the grant tool tells it: what is owed on it is Payments' own. */
export type OwedGrantFacts = Omit<OwedChoices['grants'][number], 'owedMinor'>;

/** The grant tool, as money owed back uses it. Each change is in the request's own transaction. */
export interface GrantsOwed {
  /** The payer's released awards that something was paid on; none where the grant tool is off. */
  ofPayer(tx: Tx, payerPartyId: string): Promise<readonly OwedGrantFacts[]>;
  /** One released award that something was paid on, with who it was paid to; null where there is none. */
  one(tx: Tx, grantId: string): Promise<(OwedGrantFacts & { readonly payerId: string }) | null>;
  /** Each of `ids` that is a grant, whether or not the grant tool is on. */
  named(
    tx: Tx,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, Pick<OwedGrantFacts, 'id' | 'title' | 'awardedOn' | 'path'>>>;
  /** Records a repayment on the grant, or says that more would come back than was paid. */
  repaid(
    tx: Tx,
    context: FinanceContext,
    repayment: {
      readonly grantId: string;
      readonly amountMinor: number;
      readonly receivedOn: string;
      readonly reference: string | null;
    },
  ): Promise<{ readonly id: string } | 'over'>;
  /** Voids a repayment recorded that way. */
  unpaid(tx: Tx, context: FinanceContext, repaymentId: string): Promise<void>;
}

/** Who a reminder about money owed may go to, through the party module's own server. */
export interface OwedPeople {
  /** The payer's current contacts, or the payer where it is a person. */
  of(
    tx: Tx,
    payerPartyId: string,
  ): Promise<readonly { readonly id: string; readonly name: string; readonly canEmail: boolean }[]>;
  /** Queues the reminder's email, sent by the worker once this request commits. */
  queue(tx: Tx, context: FinanceContext, chaseId: string): Promise<void>;
}

/** An award as the accounts package is told of it (ADR 0073). */
export interface AccountsAward {
  /** The grant's id. */
  readonly id: string;
  readonly payeeId: string;
  /** The day the applicant was told. */
  readonly awardedOn: string;
  readonly programme: { readonly id: string; readonly title: string };
  readonly currency: string;
  /** What is owed on it whatever happens: its amount, less what waits on a condition. */
  readonly liabilityMinor: number;
  /** The part that waits on a condition, which the accounts are not told of until it is met. */
  readonly contingentMinor: number;
  /** The ids of its instalments, which its payments name as their source. */
  readonly instalmentIds: readonly string[];
  /** The repayments recorded on it. */
  readonly repayments: readonly {
    readonly id: string;
    readonly receivedOn: string;
    readonly amountMinor: number;
  }[];
}

/** A project of the organisation's own, as the accounts package is told of it. */
export interface AccountsProject {
  readonly id: string;
  readonly name: string;
  /** What it takes in all, which its funds share out. */
  readonly amountMinor: number;
  /** The ids of its contracts' payments, which its payments here name as their source. */
  readonly paymentIds: readonly string[];
}

/**
 * A sum that reached the bank for gifts or Gift Aid, as the accounts package
 * is told of it (ADR 0102). Its lines in, less its lines out, are
 * `netMinor`, which is below zero where money left the bank.
 */
export interface AccountsIncome {
  readonly id: string;
  /** What it is, such as `Stripe payout`. */
  readonly label: string;
  /** Who paid it in, such as a payment service; null where donors did. */
  readonly payer: string | null;
  readonly reference: string | null;
  readonly arrivedOn: string;
  readonly currency: string;
  readonly netMinor: number;
  readonly path: string;
  readonly lines: readonly {
    readonly kind: 'gift' | 'gift_aid' | 'refund' | 'dispute' | 'fee' | 'other';
    readonly amountMinor: number;
    readonly out: boolean;
    readonly fundId: string | null;
  }[];
}

/** The funds, and the parts of awards and payments that draw on them, by the award's or payment's id. */
export interface AccountsFunds {
  readonly funds: readonly {
    readonly id: string;
    readonly name: string;
    readonly code: string | null;
  }[];
  readonly parts: ReadonlyMap<
    string,
    readonly { readonly fundId: string; readonly amountMinor: number }[]
  >;
  /** Where income goes that nobody chose a fund for, if the organisation says. */
  readonly incomeFundId: string | null;
}

/** One piece of work for the worker on a link. */
export interface AccountsWork {
  readonly linkId: string;
  readonly task: 'refresh' | 'send' | 'check';
  /** How many times in a row the package could not be asked. */
  readonly tries: number;
}

/** What the link to the accounts package needs from the rest of the server. */
export interface AccountsParts {
  /** Every award the applicant has been told of; none where the grant tool is off. */
  readonly awards: (tx: Tx) => Promise<readonly AccountsAward[]>;
  /** Every project with any money to it; none where Activities is off. */
  readonly projects: (tx: Tx) => Promise<readonly AccountsProject[]>;
  /** Every sum that reached the bank from a day on; null where Fundraising is off. */
  readonly income: (tx: Tx, from: string) => Promise<readonly AccountsIncome[] | null>;
  /** Every programme; none where the grant tool is off. */
  readonly programmes: (
    tx: Tx,
  ) => Promise<readonly { readonly id: string; readonly title: string }[]>;
  /** None where Fund Accounting is off. */
  readonly funds: (tx: Tx) => Promise<AccountsFunds>;
  /** Seals a package's credentials; undefined where the server has no key for them. */
  readonly seal:
    | ((
        place: AccountsPlace,
        secret: string,
      ) => { readonly sealed: Buffer; readonly keyVersion: number })
    | undefined;
  /** Seals a member's sign-in to the package, and the note they come back with; undefined as `seal` is. */
  readonly signIn: AccountsSignInParts | undefined;
  /** Where in the console a package sends a member back after they sign in to it. */
  readonly returnTo: (tx: Tx) => Promise<string>;
  /** Queues the work, done by the worker once this request commits. */
  readonly queue: (tx: Tx, context: FinanceContext, work: AccountsWork) => Promise<void>;
}

/** The link a sealed value is kept for, and for no other. */
export interface AccountsPlace {
  readonly tenantId: string;
  readonly linkId: string;
}

export interface AccountsSignInParts {
  readonly seal: (
    place: AccountsPlace,
    words: string,
  ) => { readonly sealed: Buffer; readonly keyVersion: number };
  /** What a member's browser takes to the package and brings back, so no one else's answer is taken. */
  readonly note: (place: AccountsPlace, by: AccountsSignInBy) => string;
  /** Whether a note was made for this member and this link, a few minutes ago at most, and no one has signed in since. */
  readonly isNote: (place: AccountsPlace, by: AccountsSignInBy, note: string) => boolean;
}

/** Who begins or finishes a sign-in, and when anyone last finished one, so that each works once. */
export interface AccountsSignInBy {
  readonly memberId: string;
  readonly lastAt: Date | null;
}

/** What the platform passes in. */
export interface FinanceDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** Seals and opens bank details, or undefined where the server has no key: they then cannot be entered, shown or paid. */
  readonly vault: BankDetailsVault | undefined;
  /** The SHA-256 of a payment file's bytes. */
  readonly sha256: (text: string) => Buffer;
  /** A new random id, for a row whose sealed values are bound to it before it is stored. */
  readonly newId: () => string;
  /** The name of each of `partyIds` that is a party of the tenant, through the party module's own server. */
  readonly payeeNames: (
    tx: Tx,
    partyIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string>>;
  /** What the other tools tell the ledger export; none where no tool asks for payments. */
  readonly ledger?: LedgerSources;
  readonly grants: GrantsOwed;
  readonly people: OwedPeople;
  readonly accounts: AccountsParts;
  /** The ids of the active members who hold a permission. */
  readonly membersWith: (
    tx: Tx,
    permission: 'finance.payment_runs.approve' | 'platform.approvals.decide',
  ) => Promise<readonly string[]>;
  /**
   * Which of `partyIds` may be on a sanctions list, as Due Diligence found:
   * `confirmed` by somebody, or `possible` while nobody has settled it. None
   * where the organisation does not use Due Diligence.
   */
  readonly sanctionsMatches: (
    tx: Tx,
    partyIds: readonly string[],
  ) => Promise<ReadonlyMap<string, 'confirmed' | 'possible'>>;
  /** Members' names by membership id. */
  readonly memberNames: (
    tx: Tx,
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** The organisation's own name, as its emails sign it. */
  readonly organisationName: (tx: Tx) => Promise<string>;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: FinanceContext;
  readonly input: I;
}

/** Which of these requests, by source id, are for a grant whose offer has since been withdrawn. */
export const withdrawnSources = async (
  tx: Tx,
  deps: Pick<FinanceDependencies, 'ledger'>,
  rows: readonly { source_module: string; source_kind: string; source_id: string }[],
): Promise<ReadonlySet<string>> =>
  (await deps.ledger?.withdrawn(
    tx,
    rows.map((row) => ({ module: row.source_module, kind: row.source_kind, id: row.source_id })),
  )) ?? new Set();

export const iso = (time: Date): string => time.toISOString();

/** The transaction's tenant, which the sealed values are bound to. */
export async function tenantOf(tx: Tx): Promise<string> {
  const { tenant } = await financeDb(tx)
    .selectNoFrom((eb) => eb.fn<string>('app.current_tenant_id', []).as('tenant'))
    .executeTakeFirstOrThrow();
  return tenant;
}

/** The name of a database refusal: its constraint, where the error carries one. */
export function constraintOf(error: unknown): string | undefined {
  const { constraint } = error as { constraint?: unknown };
  return typeof constraint === 'string' ? constraint : undefined;
}

export const isoOrNull = (time: Date | null): string | null =>
  time === null ? null : time.toISOString();

/** A problem with one field of the request's body. */
export function fieldProblem(deps: Pick<FinanceDependencies, 'refuse'>) {
  return (name: string, message: FinanceMessage): Error =>
    deps.refuse(400, message, [{ field: `body.${name}`, message }]);
}

/** The changed fields of `after`, by column, for an audit event. A field in `unkept` is named alone. */
export function changesBetween(
  table: string,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  unkept: readonly string[] = [],
): Record<string, { before?: unknown; after?: unknown }> {
  const changes: Record<string, { before?: unknown; after?: unknown }> = {};
  for (const [column, value] of Object.entries(after)) {
    if (JSON.stringify(before[column] ?? null) === JSON.stringify(value ?? null)) continue;
    changes[`${table}.${column}`] = unkept.includes(column)
      ? {}
      : { before: before[column] ?? null, after: value };
  }
  return changes;
}

/** One page of rows, and the page it is: the last one, for a page past the end. */
export function pageOf<T>(rows: readonly T[], page: number, size: number) {
  const last = Math.max(1, Math.ceil(rows.length / size));
  const shown = Math.min(page, last);
  return { rows: rows.slice((shown - 1) * size, shown * size), page: shown };
}
