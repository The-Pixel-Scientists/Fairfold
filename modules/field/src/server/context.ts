// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the Field App's handlers read from the platform (ADR 0016). The
// module never imports from the API: the API passes in what a handler needs
// from the request, the platform and the tools whose records go on a phone.

import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/field';
import type { Permission, SwitchableModuleId } from '@pixel-scientists/domain/platform';

import type { FieldAuditAction } from '../contracts/index.ts';
import type { Sha256 } from './merge.ts';
import type { FieldSource } from './source.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** The module's own tables; Pick turns the generated interface into the plain type Kysely extends with. */
export const fieldDb = (tx: Tx) => tx.$extendTables<Pick<DB, keyof DB>>();

export type FieldDb = ReturnType<typeof fieldDb>;

/** What a handler reads from the request context. */
export interface FieldContext {
  readonly audit: {
    record(event: {
      readonly action: FieldAuditAction;
      readonly entityId: string;
      readonly subjectPartyId?: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
    read(entity: {
      readonly action: FieldAuditAction;
      readonly entityId: string;
      readonly subjectPartyId?: string;
    }): Promise<void>;
  };
  readonly membership: {
    readonly id: string;
    readonly permissions: ReadonlySet<Permission>;
  };
}

/** What the platform passes in. */
export interface FieldDependencies<Context extends FieldContext> {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix or retry, in plain words that show nothing they sent. */
  readonly refuse: (status: 400 | 409, detail: string) => Error;
  readonly sha256: Sha256;
  /** Every kind of record a tool offers, read when a request runs. */
  readonly sources: () => readonly FieldSource<Tx, Context>[];
  /** The tools switched on for the tenant. */
  readonly toolsOn: (tx: Tx) => Promise<ReadonlySet<SwitchableModuleId>>;
  /** The tenant's time zone, which the figures' months are counted in. */
  readonly timeZone: (tx: Tx) => Promise<string>;
  readonly toolName: (module: SwitchableModuleId) => string;
  /** Members' names by membership id, null for one with none on record. */
  readonly memberNames: (
    tx: Tx,
    membershipIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** Whether each file is the member's own upload, clean and not used anywhere yet. */
  readonly filesReady: (
    tx: Tx,
    fileIds: readonly string[],
    membershipId: string,
  ) => Promise<boolean>;
}

export interface Args<Context, I> {
  readonly tx: Tx;
  readonly context: Context;
  readonly input: I;
}

export const iso = (time: Date): string => time.toISOString();
export const isoOrNull = (time: Date | null): string | null => time?.toISOString() ?? null;
