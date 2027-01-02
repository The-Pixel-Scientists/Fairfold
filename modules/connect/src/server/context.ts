// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What connect's handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from its own settings.

import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/connect';
import type { ProposedRecord, ProposedValues } from '@pixel-scientists/domain/api';
import type { FieldProblem, Permission } from '@pixel-scientists/domain/platform';

import type { ConnectAuditAction, ToolWork } from '../contracts/index.ts';

/** The caller's transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** connect's tables, what a delivery reads of an event, and the tenant's module switch. */
// A mapped type, not the interface itself, so that it has the index signature Kysely asks for.
type ConnectTables = { [Table in keyof DB]: DB[Table] } & {
  'app.event_outbox': {
    id: string;
    type: string;
    sequence: string;
    payload: unknown;
    occurred_at: Date;
  };
  'app.tenant_module': { module: string; enabled: boolean };
  'app.membership': { id: string; user_id: string; status: string };
  'app.tenant': { id: string; slug: string };
};

/** The transaction typed to connect's tables. */
export function connectDb(tx: Tx) {
  return tx.$extendTables<ConnectTables>();
}

export type ConnectDb = ReturnType<typeof connectDb>;

/** What a handler reads from the request context. */
export interface ConnectContext {
  readonly audit: {
    record(event: {
      readonly action: ConnectAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
    read(event: { readonly action: ConnectAuditAction; readonly entityId: string }): Promise<void>;
  };
  readonly requestId: string;
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<Permission> };
}

/** An event a webhook may name, and the permission its client must hold to be sent it. */
export interface ListedEvent {
  readonly name: string;
  readonly read: Permission;
}

/** A tool in the server's catalogue: a route another module marked as wrappable (ADR 0048, control 3). */
export interface ToolEntry {
  readonly name: string;
  /** One line that says what it does. */
  readonly title: string;
  readonly module: string;
  /** The most sensitive data its answer may carry. */
  readonly carries: 'internal' | 'personal';
  /** Whether it reads, saves a draft, or proposes a change for a person to decide on. */
  readonly does: ToolWork;
  /** What a member needs, besides connecting an agent, for a call to it to be answered. */
  readonly needs: readonly Permission[];
}

/** A change another module lets an agent propose (ADR 0082), as a tool. */
export interface ProposalTool extends ToolEntry {
  /** What a member needs to make the change themselves. */
  readonly permission: Permission;
  /** Each part of the record the change may touch, by the name its reader gives it, in reading order. */
  readonly fields: Readonly<Record<string, string>>;
}

/** The record a proposed change is about, and each part of it as it stands. */
export interface OpenedRecord {
  readonly record: ProposedRecord;
  readonly now: ProposedValues;
}

/**
 * How connect reaches the changes other modules let agents propose. Every
 * method checks first that the member of `context` may make the change
 * themselves, as the change's own route would, and fails as it does.
 */
export interface ChangeGate<Context> {
  readonly tools: () => readonly ProposalTool[];
  /** The record and each part as it stands, held until the transaction ends. */
  readonly open: (at: {
    readonly tx: Tx;
    readonly context: Context;
    readonly tool: string;
    readonly params: unknown;
  }) => Promise<OpenedRecord>;
  /** What each part would become. */
  readonly becomes: (tool: string, now: ProposedValues, change: unknown) => ProposedValues;
  /** Whether the record could be saved with the change made, by its own route's rules for what it is sent. */
  readonly fits: (tool: string, now: ProposedValues, change: unknown) => boolean;
  /** The words a person reads for each value given. */
  readonly words: (at: {
    readonly tx: Tx;
    readonly context: Context;
    readonly tool: string;
    readonly params: unknown;
    readonly values: ProposedValues;
  }) => Promise<Readonly<Record<string, string | null>>>;
  /** Makes the change, through its own route's handler, in this transaction. */
  readonly make: (at: {
    readonly tx: Tx;
    readonly context: Context;
    readonly tool: string;
    readonly params: unknown;
    readonly now: ProposedValues;
    readonly change: unknown;
  }) => Promise<void>;
}

/** What the platform passes in. */
export interface ConnectDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** A new client secret for the tenant: its value, shown once, and the hash to keep. */
  readonly newClientSecret: (tenantId: string) => {
    readonly value: string;
    readonly hash: Buffer;
  };
  /**
   * A new signing secret for a webhook: its value, shown once, and its
   * sealed bytes with the key version that sealed them. Undefined while the
   * server has no connect secret.
   */
  readonly newSigningSecret:
    | ((place: { readonly tenantId: string; readonly webhookId: string }) => {
        readonly value: string;
        readonly sealed: Buffer;
        readonly keyVersion: number;
      })
    | undefined;
  /** The names of members, by membership id, for a screen that says who approved something. */
  readonly memberNames: (
    tx: Tx,
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** Every event the server's modules define. */
  readonly events: () => readonly ListedEvent[];
  /**
   * Whether a webhook's address names a host a delivery could ever reach:
   * false for one the dispatcher refuses whatever it is asked (ADR 0010),
   * such as an address of a private network or of this machine.
   */
  readonly couldDeliverTo: (url: string) => boolean;
  /** Queues one attempt at a delivery, in the request's transaction. */
  readonly queueSend: (tx: Tx, context: ConnectContext, deliveryId: string) => Promise<void>;
  /** Every tool the server's modules offer, in a fixed order. */
  readonly tools: () => readonly ToolEntry[];
  /** A new authorisation code for the tenant: its value, sent once, and the hash to keep. */
  readonly newAgentCode: (tenantId: string) => { readonly value: string; readonly hash: Buffer };
  /**
   * The address of a funder's MCP endpoint, from the funder's slug. It is
   * also who gives that funder's tokens, named in the answer that carries a
   * code (RFC 9207), and the one `resource` a token is given for (RFC 8707).
   */
  readonly endpointOf: (funder: string) => string;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: ConnectContext;
  readonly input: I;
}

/** What an answer to a replayed idempotent request reads by: the first answer's id. */
export interface ReplayArgs<I> extends Args<I> {
  readonly id: string | null;
}

const UNIQUE_VIOLATION = '23505';

/** Whether a statement failed because a row like it is already there. */
export function isTaken(error: unknown): boolean {
  return (error as { code?: unknown }).code === UNIQUE_VIOLATION;
}

/**
 * The slug of the transaction's tenant, which names the funder in every
 * address. Undefined where a credential named a tenant that does not exist.
 */
export async function funderOf(tx: Tx): Promise<string | undefined> {
  const tenant = await connectDb(tx).selectFrom('app.tenant').select('slug').executeTakeFirst();
  return tenant?.slug;
}

/** The same for a signed-in member's request, whose tenant is there. */
export async function funderHere(tx: Tx): Promise<string> {
  const funder = await funderOf(tx);
  if (funder === undefined) throw new Error('The request has no tenant.');
  return funder;
}

export const iso = (time: Date): string => time.toISOString();
export const isoOrNull = (time: Date | null): string | null => (time === null ? null : iso(time));
