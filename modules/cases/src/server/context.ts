// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Case Management's handlers read from the platform (ADR 0016). The
// module never imports from the API or reads another tool's tables: the API
// passes in what a handler needs, the shared reach filter of ADR 0037
// included.

import type { AuditChanges, ExpressionBuilder, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/cases';
import type { FileView } from '@pixel-scientists/domain/files';
import type { Answers, FormDefinition } from '@pixel-scientists/domain/forms';
import type { FieldProblem, Permission } from '@pixel-scientists/domain/platform';

import type { CaseAuditAction, CaseRefusal } from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** A jsonb column, which pg reads as a value and takes as text. */
type Json = {
  readonly __select__: unknown;
  readonly __insert__: string | undefined;
  readonly __update__: string;
};

export type Tables = Omit<
  DB,
  | 'cases.setting'
  | 'cases.service'
  | 'cases.assessment_version'
  | 'cases.assessment'
  | 'cases.earlier_closing'
> & {
  'cases.setting': Omit<DB['cases.setting'], 'lists'> & { lists: Json };
  'cases.service': Omit<DB['cases.service'], 'form_fields'> & { form_fields: Json };
  'cases.assessment_version': Omit<DB['cases.assessment_version'], 'definition'> & {
    definition: Json;
  };
  'cases.assessment': Omit<DB['cases.assessment'], 'answers'> & { answers: Json };
  'cases.earlier_closing': Omit<DB['cases.earlier_closing'], 'outcomes'> & { outcomes: Json };
};

/** The module's own tables. */
export const casesDb = (tx: Tx) => tx.$extendTables<Tables>();

export type CasesDb = ReturnType<typeof casesDb>;

/** What a handler reads from the request context. */
export interface CaseContext {
  readonly audit: {
    record(event: {
      readonly action: CaseAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
    read(entity: { readonly action: CaseAuditAction; readonly entityId: string }): Promise<void>;
  };
  readonly membership: {
    readonly id: string;
    readonly permissions: ReadonlySet<Permission>;
  };
  /** Ties the events the database writes to the request that asked. */
  readonly requestId: string;
}

/** A framework in Impact, with the outcomes a case is closed against. */
export interface Framework {
  readonly id: string;
  readonly name: string;
  /** False once archived, and with Impact switched off: its names are still read for the figures. */
  readonly inUse: boolean;
  readonly outcomes: readonly { readonly id: string; readonly name: string }[];
}

export interface Team {
  readonly id: string;
  readonly name: string;
  readonly inUse: boolean;
  /** Its current members, by membership id. */
  readonly members: readonly string[];
}

/** One response to a service's form, with its answers and the questions they were given to. */
export interface FormResponse {
  readonly id: string;
  readonly formId: string;
  readonly submittedAt: Date;
  readonly definition: FormDefinition;
  readonly answers: Answers;
}

/** The condition that keeps a query on `cases.case` to what the member can open. */
export type Reach = <TB extends keyof Tables>(
  eb: ExpressionBuilder<Tables, TB>,
) => ReturnType<ExpressionBuilder<Tables, TB>['and']>;

/** What the platform passes in. */
export interface CaseDependencies<Context extends CaseContext> {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix or retry, in plain words that show nothing they sent. */
  readonly refuse: (
    status: 400 | 409,
    detail: CaseRefusal,
    errors?: readonly FieldProblem[],
  ) => Error;
  readonly reach: (context: Context, rule: 'reachable' | 'caseload') => Reach;
  /** When the member's emergency access to a case ends, or null with none. */
  readonly grantEnds: (tx: Tx, caseId: string, membershipId: string) => Promise<Date | null>;
  /** Members' names by membership id, null for one with none on record. */
  readonly memberNames: (
    tx: Tx,
    membershipIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** The active members who hold a permission, by membership id. */
  readonly membersWith: (tx: Tx, permission: Permission) => Promise<readonly string[]>;
  readonly teams: (tx: Tx) => Promise<readonly Team[]>;
  /** Impact's frameworks, archived ones too. */
  readonly frameworks: (tx: Tx) => Promise<readonly Framework[]>;
  /** Forms anyone may answer, with the questions of the version in use; none with Forms off. */
  readonly forms: (tx: Tx) => Promise<
    readonly {
      readonly id: string;
      readonly name: string;
      readonly questions: readonly { readonly id: string; readonly label: string }[];
    }[]
  >;
  /** Submitted responses to these forms that nobody has taken in, oldest first. Records each as read. */
  readonly waitingResponses: (
    tx: Tx,
    context: Context,
    formIds: readonly string[],
    limit: number,
  ) => Promise<readonly FormResponse[]>;
  readonly countWaiting: (tx: Tx, formIds: readonly string[]) => Promise<number>;
  readonly response: (tx: Tx, responseId: string) => Promise<FormResponse | null>;
  /** CRM's names, for a member who may read CRM. An id with no live record is left out. */
  readonly people: (tx: Tx, ids: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  readonly organisations: (tx: Tx, ids: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  /** Files that are still there, by id. */
  readonly files: (tx: Tx, ids: readonly string[]) => Promise<ReadonlyMap<string, FileView>>;
  /** Whether a file is the member's own upload, clean and not used anywhere yet. Locks it. */
  readonly fileReady: (tx: Tx, fileId: string, membershipId: string) => Promise<boolean>;
  /** Appends a configuration version (architecture rule 10). */
  readonly recordConfig: (
    tx: Tx,
    authorId: string,
    entityType: 'cases.setting' | 'cases.service' | 'cases.assessment_form',
    entityId: string,
    changes: unknown,
  ) => Promise<void>;
}

export interface Args<Context, I> {
  readonly tx: Tx;
  readonly context: Context;
  readonly input: I;
}

/** `params` of a route on one case. */
export interface OfCase {
  readonly caseId: string;
}

export const iso = (time: Date): string => time.toISOString();
export const isoOrNull = (time: Date | null): string | null => time?.toISOString() ?? null;

/** A `date` column as `YYYY-MM-DD`: pg would read it as a time in the server's own zone. */
export const dayOf = <TB extends keyof Tables>(
  eb: ExpressionBuilder<Tables, TB>,
  column: Parameters<ExpressionBuilder<Tables, TB>['ref']>[0],
) => eb.cast<string>(eb.ref(column), 'text');

export const tenantId = <TB extends keyof Tables>(eb: ExpressionBuilder<Tables, TB>) =>
  eb.fn<string>('app.current_tenant_id', []);

/** `day` moved by whole days. */
export function addDays(day: string, days: number): string {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

const codeOf = (error: unknown): unknown => (error as { code?: unknown }).code;

export const isTaken = (error: unknown): boolean => codeOf(error) === '23505';

/** A trigger refused what the state of the record does not allow. */
export const isRefusedState = (error: unknown): boolean => codeOf(error) === '55000';

/** The changed columns, each with its value before and after. The audit writer drops a value it may not keep. */
export function changesOf(
  table: string,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): AuditChanges {
  const text = (value: unknown) => JSON.stringify(value ?? null);
  return Object.fromEntries(
    Object.keys(after)
      .filter((column) => text(before[column]) !== text(after[column]))
      .map((column) => [
        `${table}.${column}`,
        { before: before[column] ?? null, after: after[column] ?? null },
      ]),
  );
}
