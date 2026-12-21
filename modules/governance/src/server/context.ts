// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the governance handlers read from the platform (ADR 0016). The
// module never imports from the API: the API passes in what a handler needs
// from the request and from the platform.

import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/governance';
import type { FieldProblem } from '@pixel-scientists/domain/platform';

import type { GovernanceAuditAction, GovernanceMessage } from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/**
 * Dates are read and written as text, `YYYY-MM-DD`: pg would otherwise read
 * a date as a time in the server's zone. Every select casts them to text.
 */
type GovernanceTables = Omit<
  DB,
  | 'governance.meeting'
  | 'governance.decision_record'
  | 'governance.board_member'
  | 'governance.declared_interest'
  | 'governance.delegation_rule'
> & {
  'governance.board_member': Omit<
    DB['governance.board_member'],
    'started_on' | 'ended_on' | 'term_ends_on'
  > & {
    started_on: string | null;
    ended_on: string | null;
    term_ends_on: string | null;
  };
  'governance.declared_interest': Omit<
    DB['governance.declared_interest'],
    'declared_on' | 'ended_on'
  > & { declared_on: string; ended_on: string | null };
  'governance.delegation_rule': Omit<DB['governance.delegation_rule'], 'ends_on'> & {
    ends_on: string | null;
  };
  'governance.meeting': Omit<DB['governance.meeting'], 'held_on'> & { held_on: string };
  'governance.decision_record': Omit<DB['governance.decision_record'], 'decided_on'> & {
    decided_on: string;
  };
};

/** The transaction typed to the governance tables. */
export function governanceDb(tx: Tx) {
  return tx.$extendTables<GovernanceTables>();
}

export type GovernanceDb = ReturnType<typeof governanceDb>;

/** What a handler reads from the request context. */
export interface GovernanceContext {
  readonly audit: {
    record(event: {
      readonly action: GovernanceAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
    }): Promise<void>;
    /** Record a sensitive read. */
    read(entity: {
      readonly action: GovernanceAuditAction;
      readonly entityId: string;
    }): Promise<void>;
  };
  readonly membership: { readonly id: string };
}

/** A team as the platform lists it. */
export interface TeamName {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
}

/** A person as the shared record names them. */
export interface PersonLabel {
  /** Null for a person with no name on record, as an erased one has none. */
  readonly name: string | null;
  /** False once the record is merged into another or erased. */
  readonly current: boolean;
}

/** What the platform passes in. */
export interface GovernanceDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** The tenant's teams, archived ones included, through the platform (ADR 0016). */
  readonly teams: (tx: Tx) => Promise<readonly TeamName[]>;
  /**
   * Names by person id from the shared record, through the party module
   * (ADR 0016). An id the tenant has no person for is left out.
   */
  readonly people: (
    tx: Tx,
    personIds: readonly string[],
  ) => Promise<ReadonlyMap<string, PersonLabel>>;
  /**
   * Organisations' names by id from the shared record, through the party
   * module (ADR 0016). An id the tenant has no organisation for is left out.
   */
  readonly organisations: (
    tx: Tx,
    organisationIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string>>;
  /** Today's date, `YYYY-MM-DD`, in the tenant's time zone; UTC's when left out. */
  readonly today?: (tx: Tx) => Promise<string>;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: GovernanceContext;
  readonly input: I;
}

export interface BoardParams {
  readonly params: { readonly boardId: string };
}

const UNIQUE_VIOLATION = '23505';

/** Whether a statement failed because a row like it is already there. */
export function isTaken(error: unknown): boolean {
  return (error as { code?: unknown }).code === UNIQUE_VIOLATION;
}

export const iso = (time: Date): string => time.toISOString();

/** A problem with one field of the request's body. */
export function fieldProblem(deps: GovernanceDependencies) {
  return (name: string, message: GovernanceMessage): Error =>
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
    if (before[column] === value) continue;
    changes[`${table}.${column}`] = unkept.includes(column)
      ? {}
      : { before: before[column], after: value };
  }
  return changes;
}
