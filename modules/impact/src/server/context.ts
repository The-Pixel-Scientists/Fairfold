// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the impact handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from other modules.

import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/impact';
import type { FileRefusal, FileType, FileView } from '@pixel-scientists/domain/files';
import { currencyOf, type FieldProblem } from '@pixel-scientists/domain/platform';

import type {
  FrameworkChange,
  ImpactAuditAction,
  IndicatorUnit,
  Measure,
} from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** The file columns a result's evidence is checked against (ADR 0030). */
type FileTables = {
  'app.file': {
    id: string;
    name: string;
    content_type: string;
    size_bytes: string;
    created_at: Date;
    scan_state: string;
    linked_at: Date | null;
    erased_at: Date | null;
  };
};

/**
 * A table whose period is read and compared as text, `YYYY-MM-DD`: pg would
 * otherwise read a date as a time in the server's zone. Every select casts
 * the two columns to text.
 */
type Dated<T> = Omit<T, 'period_start' | 'period_end'> & {
  period_start: string;
  period_end: string;
};

type ImpactTables = Omit<DB, 'impact.target' | 'impact.result' | 'impact.reported_figure'> & {
  'impact.target': Dated<DB['impact.target']>;
  'impact.result': Dated<DB['impact.result']>;
  'impact.reported_figure': Dated<DB['impact.reported_figure']>;
} & FileTables;

/** The transaction typed to the impact tables. */
export function impactDb(tx: Tx) {
  return tx.$extendTables<ImpactTables>();
}

export type ImpactDb = ReturnType<typeof impactDb>;

/** What a handler reads from the request context. */
export interface ImpactContext {
  readonly audit: {
    record(event: {
      readonly action: ImpactAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
    /** A read worth recording, such as an export. */
    read(entity: { readonly action: ImpactAuditAction; readonly entityId: string }): Promise<void>;
  };
  /** Writes the framework's next configuration version (rule 10) in the request's transaction. */
  readonly config: {
    record(
      entityType: 'impact.framework',
      entityId: string,
      diff: FrameworkChange[],
    ): Promise<void>;
  };
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<string> };
  readonly session: { readonly userId: string };
  /** The file service, bound to the request's transaction: for a grantee's evidence. */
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

/** A form's answers to the questions that ask for an indicator, added up. */
export interface FormAnswers {
  readonly title: string;
  readonly questions: readonly {
    readonly frameworkId: string;
    readonly indicatorId: string;
    readonly question: string;
    readonly answered: number;
    readonly total: number;
    /** What the amounts are in; null for a number that is not money. */
    readonly currency: string | null;
  }[];
  /** Whether there were more responses than are added up at once. */
  readonly more: boolean;
}

/**
 * What a service's cases come to over some months. A number from 1 to 4
 * could point to a person, so Case Management gives null in its place.
 */
export interface CaseworkCounts {
  readonly name: string;
  /** The framework its cases close against; null for none. */
  readonly frameworkId: string | null;
  readonly referred: number | null;
  readonly opened: number | null;
  readonly closed: number | null;
  /** Of the cases closed, those that reached an outcome in full, and in full or in part. */
  readonly outcomes: ReadonlyMap<
    string,
    { readonly reached: number | null; readonly partly: number | null }
  >;
}

/** What the platform passes in. */
export interface ImpactDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** Whether the tenant has the programme, through grants' own server (ADR 0016). */
  readonly programmeExists: (tx: Tx, programmeId: string) => Promise<boolean>;
  /** Every programme the tenant has, by title, through grants' own server (ADR 0016). */
  readonly programmeTitles: (tx: Tx) => Promise<{ id: string; title: string }[]>;
  /**
   * The programme of a submitted application the tenant has, or null when it
   * has none with this id, through grants' own server (ADR 0016).
   */
  readonly submissionProgramme: (tx: Tx, applicationId: string) => Promise<string | null>;
  /**
   * The caller's own application with a released award, its programme,
   * whether it is closed and the day it was agreed to start, or null, through grants' own server (ADR 0016).
   * With `lock` the application is held until the transaction ends.
   */
  readonly ownGrant: (
    tx: Tx,
    userId: string,
    applicationId: string,
    lock?: boolean,
  ) => Promise<{
    id: string;
    programmeId: string;
    closed: boolean;
    startsOn: string | null;
  } | null>;
  /** Each grant's name for staff, through grants' own server (ADR 0016). */
  readonly grantLabels: (
    tx: Tx,
    applicationIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string>>;
  /** The progress reports a grant has sent, the latest due first, through grants' own server (ADR 0016). */
  readonly sentReports: (
    tx: Tx,
    applicationId: string,
  ) => Promise<readonly { id: string; title: string; dueOn: string }[]>;
  /** What each progress report is called, by id, through grants' own server (ADR 0016). */
  readonly reportTitles: (
    tx: Tx,
    reportIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string>>;
  /**
   * Those of the charity's own projects the tenant has, with the frameworks
   * each reports against, through Activities' own server (ADR 0016).
   */
  readonly projects: (
    tx: Tx,
    projectIds: readonly string[],
  ) => Promise<ReadonlyMap<string, { name: string; frameworkIds: readonly string[] }>>;
  /**
   * What a form's answers come to between two days, both counted, in the
   * tenant's time zone, or null when it has no such form, through Forms' own
   * server (ADR 0016).
   */
  readonly formAnswers: (
    tx: Tx,
    formId: string,
    days: { readonly from?: string | undefined; readonly to?: string | undefined },
  ) => Promise<FormAnswers | null>;
  /** The title of each form, by id. */
  readonly formTitles: (tx: Tx, formIds: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  /**
   * What a service's cases come to between two months, `YYYY-MM`, both
   * counted, or null when it has no such service, through Case Management's
   * own server (ADR 0016, ADR 0092).
   */
  readonly caseworkCounts: (
    tx: Tx,
    serviceId: string,
    months: { readonly from: string; readonly to: string },
  ) => Promise<CaseworkCounts | null>;
  /** The name of each casework service, by id. */
  readonly caseServiceNames: (
    tx: Tx,
    serviceIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string>>;
  /** Today's date in the tenant's time zone. */
  readonly today: (tx: Tx) => Promise<string>;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: ImpactContext;
  readonly input: I;
}

export interface FrameworkParams {
  readonly params: { readonly frameworkId: string };
}

const UNIQUE_VIOLATION = '23505';

/** Whether a statement failed because a row like it is already there. */
export function isTaken(error: unknown): boolean {
  return (error as { code?: unknown }).code === UNIQUE_VIOLATION;
}

/** A figure as the database holds it, which pg reads as text. */
export const figure = (value: string): number => Number(value);

/** What an indicator's figures are of, from its row. */
export const measureOf = (row: {
  readonly unit: string;
  readonly unit_label: string;
  readonly currency: string | null;
}): Measure => ({
  unit: row.unit as IndicatorUnit,
  unitLabel: row.unit_label,
  currency: row.currency === null ? null : currencyOf(row.currency),
});

export const iso = (time: Date): string => time.toISOString();
