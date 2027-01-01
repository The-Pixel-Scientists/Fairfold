// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the privacy handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from the platform's own tables.

import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/privacy';
import type { FileRefusal, FileType, FileView } from '@pixel-scientists/domain/files';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import type { ConfigDiff } from '@pixel-scientists/domain/platform/settings';

import type { PrivacyAuditAction, RequestColleague } from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** A table whose date columns are read and written as text, `YYYY-MM-DD`: pg would otherwise read a date as a time in the server's zone. */
type DateText<T, K extends keyof T> = Omit<T, K> & {
  [P in K]: null extends T[P] ? string | null : string;
};

type PrivacyTables = Omit<
  DB,
  | 'privacy.rights_request'
  | 'privacy.request_clock_event'
  | 'privacy.request_task'
  | 'privacy.request_reminder'
  | 'privacy.deadline_reminder'
  | 'privacy.legal_hold'
  | 'privacy.dpia'
> & {
  'privacy.rights_request': DateText<DB['privacy.rights_request'], 'received_on' | 'due_on'>;
  'privacy.request_clock_event': DateText<DB['privacy.request_clock_event'], 'occurred_on'>;
  'privacy.request_task': DateText<DB['privacy.request_task'], 'due_on'>;
  'privacy.request_reminder': DateText<DB['privacy.request_reminder'], 'due_on'>;
  'privacy.deadline_reminder': DateText<DB['privacy.deadline_reminder'], 'due_on'>;
  'privacy.legal_hold': DateText<DB['privacy.legal_hold'], 'review_on'>;
  'privacy.dpia': DateText<DB['privacy.dpia'], 'review_on'>;
} & {
  'app.membership': { id: string; status: string };
  'app.file': {
    id: string;
    name: string;
    content_type: string;
    size_bytes: string;
    erased_at: Date | null;
  };
};

/** The transaction typed to the privacy tables. */
export function privacyDb(tx: Tx) {
  return tx.$extendTables<PrivacyTables>();
}

export type PrivacyDb = ReturnType<typeof privacyDb>;

/** What a handler reads from the request context. */
export interface PrivacyContext {
  readonly audit: {
    record(event: {
      readonly action: PrivacyAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
    /** A sensitive read. */
    read(entity: { readonly action: PrivacyAuditAction; readonly entityId: string }): Promise<void>;
  };
  /** Writes a configuration version (rule 10). */
  readonly config: {
    record(
      entityType: 'privacy.portal_setting',
      entityId: string,
      diff: ConfigDiff<'privacy.portal_setting'>,
    ): Promise<unknown>;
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
  readonly requestId: string;
  readonly session: { readonly tenant: string };
  readonly membership: { readonly id: string };
}

/** The portal's context: whose account it is, to find their own person. */
export interface PortalContext extends PrivacyContext {
  readonly session: {
    readonly tenant: string;
    readonly userId: string;
    readonly email: () => Promise<string>;
  };
}

/** What the platform passes in. */
export interface PrivacyDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  readonly tenantTimeZone: (tx: Tx, tenant: string) => Promise<string>;
  /** The one server clock every deadline is judged by, so a test can fix it. */
  readonly now: () => Date;
  /** The funder's own days off, `YYYY-MM-DD`, for the rights request clock. Weekends need no entry. */
  readonly nonWorkingDates: (tx: Tx, tenant: string) => Promise<ReadonlySet<string>>;
  /** The caller's own person record, started from their account the first time. */
  readonly ownPerson: (tx: Tx, context: PortalContext) => Promise<string>;
  /** The active members who may manage requests today. */
  readonly requestManagers: (tx: Tx) => Promise<readonly string[]>;
  /** The team's active members by name, whom a request's task may go to. */
  readonly colleagues: (tx: Tx) => Promise<readonly RequestColleague[]>;
  /** Queues the email for one `privacy.request_reminder` row, in the same transaction. */
  readonly queueReminder: (tx: Tx, context: PrivacyContext, reminderId: string) => Promise<void>;
  /** The active members who may manage breaches today. */
  readonly breachManagers: (tx: Tx) => Promise<readonly string[]>;
  /** Queues the email for one `privacy.deadline_reminder` row, in the same transaction. */
  readonly queueDeadlineReminder: (
    tx: Tx,
    context: PrivacyContext,
    reminderId: string,
  ) => Promise<void>;
  /** Records that the person asked for all marketing to stop, on every channel. */
  readonly stopMarketing: (tx: Tx, context: PrivacyContext, personId: string) => Promise<void>;
  /** People's names by id, null where the record gives none. */
  readonly personNames: (
    tx: Tx,
    personIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: PrivacyContext;
  readonly input: I;
}

/** What an answer to a replayed idempotent request reads by: the first answer's id. */
export interface ReplayArgs<I> extends Args<I> {
  readonly id: string | null;
}

/** The words of a refusal the contracts have no message for. None repeats what was sent. */
export const refusals = {
  page: 'This page of results is no longer available. Start again from the first page.',
  person: 'Choose a person from your records.',
  assignee: 'Choose an active member of your team.',
  activities: 'Choose processing activities from your records.',
  tooManyTasks: 'This request has the most tasks it can take. Complete or change one of them.',
  clockBusy: 'The clock cannot take this change. Reload the request and try again.',
  erased: "This person's data has been erased, so the text cannot change.",
  portalOff:
    'We do not take these requests here at the moment. Contact us instead, using the details on this page.',
  alreadyAsked:
    'You have already sent a request like this, and it is still open. Write to us about it there.',
  requestClosed: 'This request is closed. Send a new one if you need to.',
  tooManyMessages: 'This request has the most messages it can take.',
  notFromPortal:
    'This request did not come from the portal, so the person cannot read a message here.',
  fileNotFromPortal:
    'This request did not come from the portal, so the person cannot pick up a file here.',
  fileClosed: 'This request is closed, so no file can be added to it.',
  fileIdentity: "Check and record the person's identity before you hand them a file.",
  tooManyFiles: 'This request has the most files it can take. Remove one first.',
  portalChannel: 'A request keeps the portal as how it arrived, and no other request can take it.',
  portalSummary:
    'The person wrote this in the portal, so it stays as they wrote it. Write to them under Messages, or add a task.',
  sameKindOpen: 'This person already has an open request of that kind from the portal.',
  holdLifted: 'This hold has been lifted. Place a new one to hold their records again.',
  alreadyNotified: 'This notification is already recorded and cannot change.',
  alreadySignedOff: 'This assessment is signed off. Reopen it to change it.',
  reviewDate: 'Enter a review date after today.',
  tooLarge: 'The screening answers or risks are too long. Shorten them and try again.',
} as const;

const PG = {
  unique: '23505',
  foreignKey: '23503',
  checkViolation: '23514',
  notInState: '55000',
} as const;

const codeOf = (error: unknown): unknown => (error as { code?: unknown }).code;

/** Whether a statement failed because a referenced row is not there for this tenant. */
export const isMissingReference = (error: unknown): boolean => codeOf(error) === PG.foreignKey;

/** Whether a unique index of this name refused the row. */
export const isDuplicate = (error: unknown, index: string): boolean =>
  codeOf(error) === PG.unique && (error as { constraint?: unknown }).constraint === index;

/** Whether a trigger refused the change as the row stands (an erased person, a closed clock). */
export const isRefusedByState = (error: unknown): boolean => codeOf(error) === PG.notInState;

/** Whether a check constraint of this name refused the row. */
export const failedCheck = (error: unknown, constraint: string): boolean =>
  codeOf(error) === PG.checkViolation &&
  (error as { constraint?: unknown }).constraint === constraint;

export const iso = (time: Date): string => time.toISOString();

/** An audit event's changes for each column that differs: ids and codes with both values, text by name only. */
export function changedColumns(
  table: string,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  columns: readonly string[],
  named: readonly string[] = [],
): AuditChanges {
  const changes: Record<string, { before?: unknown; after?: unknown }> = {};
  for (const column of columns) {
    if (before[column] !== after[column]) {
      changes[`${table}.${column}`] = { before: before[column], after: after[column] };
    }
  }
  for (const column of named) {
    if (before[column] !== after[column]) changes[`${table}.${column}`] = {};
  }
  return changes;
}
