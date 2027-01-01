// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Fund Accounting's handlers read from the platform (ADR 0016). The
// module never imports from the API: the API passes in what a handler needs
// from the request and from the other tools. It reads no other tool's
// tables: awards and their payments come through each tool's own server.

import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/funds';
import type { Currency, FieldProblem } from '@pixel-scientists/domain/platform';
import type { ApprovalRequestDetail, rejectionReasons } from '@pixel-scientists/domain/workflow';

import type { Flow, FundUse, FundsAuditAction, FundsMessage, Income } from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** Dates are read and written as text, `YYYY-MM-DD`, so no time zone touches one. */
type Dated<T, K extends keyof T> = Omit<T, K> & {
  [P in K]: null extends T[P] ? string | null : string;
};

type FundsTables = Omit<
  DB,
  | 'funds.period'
  | 'funds.fund'
  | 'funds.accounts_figure'
  | 'funds.fund_charge'
  | 'funds.entry'
  | 'funds.donor_view'
> & {
  'funds.period': Dated<DB['funds.period'], 'starts_on' | 'ends_on'>;
  'funds.fund': Dated<DB['funds.fund'], 'spend_from' | 'spend_by'>;
  'funds.accounts_figure': Dated<DB['funds.accounts_figure'], 'as_at'>;
  'funds.fund_charge': Dated<DB['funds.fund_charge'], 'starts_on' | 'ends_on'>;
  'funds.entry': Dated<DB['funds.entry'], 'moved_on' | 'covers_from' | 'covers_to'>;
  'funds.donor_view': Dated<DB['funds.donor_view'], 'given_on'>;
  'app.tenant': { id: string; base_currency: string; award_currencies: string[] };
  /** Read through the module's own link alone (ADR 0038). */
  'app.approval_request': {
    tenant_id: string;
    id: string;
    status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
    requested_by: string;
    required_approvals: number;
  };
  'app.approval_decision': {
    tenant_id: string;
    request_id: string;
    decided_by: string;
    outcome: 'approve' | 'reject';
  };
};

/** The transaction typed to the funds tables. */
export function fundsDb(tx: Tx) {
  return tx.$extendTables<FundsTables>();
}

export type FundsDb = ReturnType<typeof fundsDb>;

/** What a handler reads from the request context. */
export interface FundsContext {
  readonly audit: {
    record(event: {
      readonly action: FundsAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
  };
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<string> };
  /** The platform's approval service, bound to this request (ADR 0038). */
  readonly workflow: {
    request(input: { definitionKey: string; stepId: string }): Promise<string>;
    decide(
      requestId: string,
      decision:
        | { readonly outcome: 'approve' }
        | {
            readonly outcome: 'reject';
            readonly reasonCode: (typeof rejectionReasons)[number];
          },
    ): Promise<ApprovalRequestDetail>;
    withdraw(
      requestId: string,
      reasonCode: 'no_longer_needed' | 'made_in_error' | 'changes_needed',
    ): Promise<ApprovalRequestDetail>;
  };
}

/** Which record of which tool draws on a fund. */
export interface UseSource {
  readonly module: string;
  readonly kind: string;
  /** The kind of one payment of it, which may have funds of its own. */
  readonly paymentKind: string;
}

/** Something that draws on funds, as the tool it belongs to tells it. */
export interface SourceUse {
  readonly source: UseSource;
  readonly id: string;
  /** Who the money is for. */
  readonly name: string;
  /** It is for a person, whose name goes in nothing made for a donor. */
  readonly individual: boolean;
  /** The day it was awarded. Null where the tool keeps none. */
  readonly awardedOn: string | null;
  readonly use: FundUse;
  readonly programme: { readonly id: string; readonly title: string } | null;
  /** Where the record is in the console. */
  readonly path: string;
  /** An ISO 4217 code. */
  readonly currency: string;
  readonly amountMinor: number;
  readonly closed: boolean;
  /** Agreed with no payment date yet. */
  readonly undatedMinor: number;
  readonly flows: readonly Flow[];
}

/** What came in on a day, or went back, as the tool that recorded it tells it. */
export interface SourceIncome extends Income {
  /** Null where nobody named a fund for it. A fee names none. */
  readonly fundId: string | null;
  readonly currency: Currency;
}

/** What the platform passes in. */
export interface FundsDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** The name of each party of the tenant among `ids`, through the party module's own server. */
  readonly partyNames: (tx: Tx, ids: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  /** The tenant's programmes by title; none where the grant tool is off. */
  readonly programmes: (tx: Tx) => Promise<readonly { id: string; title: string }[]>;
  /** Everything that draws on funds, or one of them by id, from each tool that is on. */
  readonly uses: (tx: Tx, id?: string) => Promise<readonly SourceUse[]>;
  /** What an id names, before any award is made of it. Null where the tenant has no such record. */
  readonly source: (tx: Tx, id: string) => Promise<UseSource | null>;
  /** Everything that came in, from each tool that is on, day by day. */
  readonly income: (tx: Tx) => Promise<readonly SourceIncome[]>;
  /** Members' names by membership id. */
  readonly memberNames: (
    tx: Tx,
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** Today, `YYYY-MM-DD`, in the tenant's time zone. */
  readonly today: (tx: Tx) => Promise<string>;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: FundsContext;
  readonly input: I;
}

export const iso = (time: Date): string => time.toISOString();
export const isoOrNull = (time: Date | null): string | null =>
  time === null ? null : time.toISOString();

const DAY = 24 * 60 * 60 * 1000;

/** Whole days from one `YYYY-MM-DD` to another: negative when `to` is earlier. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** The name of a database refusal: its constraint, where the error carries one. */
export function constraintOf(error: unknown): string | undefined {
  const { constraint } = error as { constraint?: unknown };
  return typeof constraint === 'string' ? constraint : undefined;
}

/** The database refused to write about an erased party. */
export const isErasedParty = (error: unknown): boolean =>
  (error as { code?: unknown }).code === '55000';

/** A problem with one field of the request's body. */
export function fieldProblem(deps: FundsDependencies) {
  return (name: string, message: FundsMessage): Error =>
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
