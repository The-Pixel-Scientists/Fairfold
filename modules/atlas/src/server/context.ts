// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the atlas handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from the platform.

import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/atlas';
import type { FieldProblem } from '@pixel-scientists/domain/platform';

import type { AtlasAuditAction, AtlasMessage } from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** The transaction typed to the atlas tables. */
export function atlasDb(tx: Tx) {
  return tx.$extendTables<Pick<DB, keyof DB>>();
}

export type AtlasDb = ReturnType<typeof atlasDb>;

/** What a handler reads from the request context. */
export interface AtlasContext {
  readonly audit: {
    record(event: {
      readonly action: AtlasAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
  };
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<string> };
}

/** A grant the workspace itself has made and announced, as Grants tells it. */
export interface OwnGrant {
  readonly amountMinor: number;
  readonly currency: string;
  /** The day it was announced, `YYYY-MM-DD`. */
  readonly awardedOn: string;
  /** What it is for: the round, the programme and its summary. */
  readonly about: string;
  /** The recipient organisation's postcode, or null for a person or one with none on record. */
  readonly postcode: string | null;
}

/** An organisation in the shared record, as matching published grants needs it. */
export interface OrganisationRecord {
  readonly name: string;
  readonly identifiers: readonly {
    readonly scheme: string;
    readonly identifier: string;
    /** Whether somebody has checked the number on its register. */
    readonly verified: boolean;
  }[];
}

/** What the platform passes in. */
export interface AtlasDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** Members' names by membership id; null for one with no name on record. */
  readonly members: (
    tx: Tx,
    membershipIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** The members who may look after a gap. */
  readonly gapOwners: (tx: Tx) => Promise<readonly string[]>;
  /** Today's date, `YYYY-MM-DD`, in the tenant's time zone. */
  readonly today: (tx: Tx) => Promise<string>;
  /** The tenant's own name and currency, and the month, 1 to 12, its financial year starts in. */
  readonly books: (tx: Tx) => Promise<{
    readonly name: string;
    readonly currency: string;
    readonly yearStart: number;
  }>;
  /** An organisation in the shared record, or null where there is none to show. */
  readonly organisation: (tx: Tx, organisationId: string) => Promise<OrganisationRecord | null>;
  /** The workspace's own announced grants between two days, or null where Grants is off. */
  readonly ownGrants: (tx: Tx, from: string, to: string) => Promise<readonly OwnGrant[] | null>;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: AtlasContext;
  readonly input: I;
}

const UNIQUE_VIOLATION = '23505';

/** The constraint or index a row broke by being there already, or null for any other failure. */
export function takenBy(error: unknown): string | null {
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === UNIQUE_VIOLATION && typeof constraint === 'string' ? constraint : null;
}

export const iso = (time: Date): string => time.toISOString();
/** When something nobody has saved yet last changed, so that the first save of it is checked too (ADR 0089). */
export const NEVER = new Date(0);
export const isoOrNull = (time: Date | null): string | null => (time === null ? null : iso(time));
/** A count or an amount in minor units, which pg reads as text. */
export const num = (value: string | number | bigint | null | undefined): number =>
  Number(value ?? 0);
export const blank = (value: string): string | null => (value === '' ? null : value);

/** A problem with one field of the request's body. */
export function fieldProblem(deps: Pick<AtlasDependencies, 'refuse'>) {
  return (name: string, message: AtlasMessage): Error =>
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
