// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Activities' handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from the other tools. It reads no other tool's tables:
// awards, frameworks and payments come through each tool's own server.

import { searchKey } from '@pixel-scientists/domain/platform';
import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/dca';
import type { FileRefusal, FileType, FileView } from '@pixel-scientists/domain/files';
import type { Currency, FieldProblem } from '@pixel-scientists/domain/platform';
import type { ApprovalRequestDetail, rejectionReasons } from '@pixel-scientists/domain/workflow';

import type { DcaAuditAction, DcaMessage, dcaRefusals } from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** Dates are read and written as text, `YYYY-MM-DD`, so no time zone touches one. */
type Dated<T, K extends keyof T> = Omit<T, K> & {
  [P in K]: null extends T[P] ? string | null : string;
};

type DcaTables = Omit<
  DB,
  | 'dca.project'
  | 'dca.milestone'
  | 'dca.team_member'
  | 'dca.partner'
  | 'dca.cost'
  | 'dca.purchase'
  | 'dca.quote'
  | 'dca.contract'
  | 'dca.contract_payment'
  | 'dca.support'
  | 'dca.shared_cost'
> & {
  'dca.project': Dated<DB['dca.project'], 'starts_on' | 'ends_on'>;
  'dca.milestone': Dated<DB['dca.milestone'], 'due_on' | 'done_on'>;
  'dca.team_member': Dated<DB['dca.team_member'], 'from_on' | 'to_on'>;
  'dca.partner': Dated<DB['dca.partner'], 'from_on' | 'to_on'>;
  'dca.cost': Dated<DB['dca.cost'], 'spent_on'>;
  'dca.purchase': Dated<DB['dca.purchase'], 'needed_by'>;
  'dca.quote': Dated<DB['dca.quote'], 'received_on' | 'valid_until'>;
  'dca.contract': Dated<DB['dca.contract'], 'signed_on' | 'starts_on' | 'ends_on' | 'ended_on'>;
  'dca.contract_payment': Dated<DB['dca.contract_payment'], 'due_on' | 'paid_on'>;
  'dca.support': Dated<DB['dca.support'], 'given_on'>;
  'dca.shared_cost': Dated<DB['dca.shared_cost'], 'year_starts_on'>;
  'app.tenant': {
    id: string;
    base_currency: string;
    award_currencies: string[];
    fiscal_year_start_month: number;
  };
  'app.file': {
    id: string;
    name: string;
    content_type: string;
    size_bytes: string;
    scan_state: string;
    erased_at: Date | null;
    created_at: Date;
  };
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

/** The transaction typed to the dca tables. */
export function dcaDb(tx: Tx) {
  return tx.$extendTables<DcaTables>();
}

export type DcaDb = ReturnType<typeof dcaDb>;

/** What a handler reads from the request context. */
export interface DcaContext {
  readonly audit: {
    record(event: {
      readonly action: DcaAuditAction;
      readonly entityId: string;
      /** The partner, supplier or grantee the event is about, where it is about one. */
      readonly subjectPartyId?: string;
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
  /** The file service, bound to the request's transaction. */
  readonly files: {
    store(input: {
      readonly name: string;
      readonly bytes: Uint8Array;
      readonly allowedTypes: readonly FileType[];
      readonly maxBytes: number;
    }): Promise<{ readonly file: FileView } | { readonly refusal: FileRefusal }>;
    send(
      fileId: string,
      options: { readonly audit: boolean },
    ): Promise<{
      readonly type: FileType;
      readonly body: NodeJS.ReadableStream;
      readonly headers: Readonly<Record<string, string>>;
    }>;
  };
  /** Runs `work` once the request's transaction has committed; a failure there answers the request. */
  afterCommit(work: () => Promise<void>): void;
}

/** Where a payment asked for through Payments stands. */
export interface PaymentStanding {
  readonly status: 'waiting' | 'in_run' | 'paid';
  readonly paidOn: string | null;
  readonly cameBackOn: string | null;
}

/** Payments, as Activities reaches it (ADR 0052). */
export interface DcaPayments {
  readonly on: (tx: Tx) => Promise<boolean>;
  /** Asks for one payment; `noRate` where its currency has no exchange rate yet. */
  readonly request: (
    tx: Tx,
    context: DcaContext,
    ask: {
      readonly paymentId: string;
      readonly payeePartyId: string;
      readonly amountMinor: number;
      readonly currency: Currency;
      readonly dueOn: string;
    },
  ) => Promise<'sent' | 'noRate'>;
  readonly cancel: (
    tx: Tx,
    context: DcaContext,
    paymentId: string,
  ) => Promise<'cancelled' | 'in_run' | 'paid' | 'none'>;
  readonly states: (
    tx: Tx,
    paymentIds: readonly string[],
  ) => Promise<ReadonlyMap<string, PaymentStanding>>;
}

/** An award the applicant has been told of, as the grant tool tells it. */
export interface AwardFacts {
  readonly id: string;
  readonly title: string;
  readonly payeeId: string;
  readonly programmeId: string;
  /** `YYYY-MM-DD`. */
  readonly awardedOn: string;
  readonly currency: string;
  readonly amountMinor: number;
  /** Whether it went to a person and not an organisation. */
  readonly individual: boolean;
}

/** What the platform passes in. */
export interface DcaDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** The name of each party of the tenant among `ids`, through the party module's own server. */
  readonly partyNames: (tx: Tx, ids: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  /** Members' names by membership id. */
  readonly memberNames: (
    tx: Tx,
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** The active members who can see Activities. */
  readonly staff: (tx: Tx) => Promise<readonly string[]>;
  /** The tenant's programmes by title; none where the grant tool is off. */
  readonly programmes: (tx: Tx) => Promise<readonly { id: string; title: string }[]>;
  /** Impact's frameworks in use, by name; none where Impact is off. */
  readonly frameworks: (tx: Tx) => Promise<readonly { id: string; name: string }[]>;
  /** Released awards, of one grantee where given; none where the grant tool is off. */
  readonly awards: (tx: Tx, granteeId?: string) => Promise<readonly AwardFacts[]>;
  readonly payments: DcaPayments;
  readonly fundsOn: (tx: Tx) => Promise<boolean>;
  /** An amount in the organisation's own currency at the rate in use today; null with no rate. */
  readonly inBase: (tx: Tx, amountMinor: number, currency: string) => Promise<number | null>;
  /** Today, `YYYY-MM-DD`, in the tenant's time zone. */
  readonly today: (tx: Tx) => Promise<string>;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: DcaContext;
  readonly input: I;
}

export const iso = (time: Date): string => time.toISOString();
export const isoOrNull = (time: Date | null): string | null =>
  time === null ? null : time.toISOString();

/** The name of a database refusal: its constraint, where the error carries one. */
export function constraintOf(error: unknown): string | undefined {
  const { constraint } = error as { constraint?: unknown };
  return typeof constraint === 'string' ? constraint : undefined;
}

/** A problem with one field of the request's body. */
export function fieldProblem(deps: DcaDependencies) {
  return (name: string, message: DcaMessage): Error =>
    deps.refuse(400, message, [{ field: `body.${name}`, message }]);
}

/** Which refusal each of the database's own checks is, for a write that meets one. */
const refusals: Readonly<Record<string, keyof typeof dcaRefusals>> = {
  project_reference_once: 'referenceTaken',
  project_is_closed: 'projectClosed',
  project_unfinished: 'projectUnfinished',
  team_member_once: 'onceMember',
  partner_once: 'oncePartner',
  cost_fixed: 'costVoided',
  purchase_is_settled: 'purchaseSettled',
  purchase_is_cancelled: 'purchaseCancelled',
  purchase_approval_live: 'purchaseSettled',
  purchase_approval_settled_fixed: 'approvalSettled',
  contract_reference_once: 'contractReferenceTaken',
  contract_purchase_once: 'purchaseContracted',
  contract_payment_over: 'paymentsOver',
  contract_payment_not_planned: 'paymentNotPlanned',
  document_tenant_id_file_id_key: 'documentUsed',
  shared_cost_once: 'sharedTaken',
};

/** Whether party.refuse_erased_party() refused it: nobody writes about someone who was erased. */
const refusedAsErased = (error: unknown): boolean => {
  const { code, message } = error as { code?: unknown; message?: unknown };
  return code === '55000' && message === "An erased party's data never changes.";
};

/** Runs a write, and answers a rule the database refused it by in the words for it. */
export function refusing(deps: DcaDependencies, words: typeof dcaRefusals) {
  return async function refused<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      const refusal = refusedAsErased(error) ? 'erased' : refusals[constraintOf(error) ?? ''];
      throw refusal === undefined ? error : deps.refuse(409, words[refusal]);
    }
  };
}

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
      ([column, value]) => JSON.stringify(before[column] ?? null) !== JSON.stringify(value ?? null),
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

/** Whether any of a record's words holds what someone searched for. */
export const matches = (q: string, ...words: readonly (string | null | undefined)[]): boolean =>
  words.some(
    (word) => word !== null && word !== undefined && searchKey(word).includes(searchKey(q)),
  );

/** `YYYY-MM-DD`, `days` after `on`. */
export function daysAfter(on: string, days: number): string {
  const date = new Date(`${on}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
