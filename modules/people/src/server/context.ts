// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the people handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from other modules.

import type {
  AuditChanges,
  ExpressionBuilder,
  StringReference,
  Transaction,
} from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/people';
import type { FileRefusal, FileType, FileView } from '@pixel-scientists/domain/files';
import type { Answers, FormDefinition } from '@pixel-scientists/domain/forms';
import type { FieldProblem, PersonEmail } from '@pixel-scientists/domain/platform';
import type { ApprovalRequestDetail } from '@pixel-scientists/domain/workflow';

import {
  peopleRefusals,
  type Named,
  type PeopleAuditAction,
  type PeopleRefusal,
  type Person,
} from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** The platform's own rows the module reads: its day, its currency, its members, its files and its approvals (ADR 0038). */
type PlatformTables = {
  'app.tenant': {
    id: string;
    name: string;
    slug: string;
    status: string;
    timezone: string;
    base_currency: string;
  };
  'app.membership': { tenant_id: string; id: string; user_id: string };
  'app.file': {
    id: string;
    name: string;
    content_type: string;
    size_bytes: string;
    created_at: Date;
  };
  'app.approval_request': {
    tenant_id: string;
    id: string;
    status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
    requested_by: string;
    requested_at: Date;
    required_approvals: number;
  };
  'app.approval_decision': {
    tenant_id: string;
    request_id: string;
    decided_by: string;
    outcome: 'approve' | 'reject';
  };
};

/** The columns that hold a day. Compared and written as `YYYY-MM-DD`, and read through a cast to text. */
type DayColumn = 'reply_by' | 'seen_on' | 'starts_on';

type WithDays<Table> = {
  [Column in keyof Table]: Column extends DayColumn
    ? null extends Table[Column]
      ? string | null
      : string
    : Table[Column];
};

type Tables = { [Table in keyof DB]: WithDays<DB[Table]> } & PlatformTables;

/** The transaction typed to the people tables. */
export function peopleDb(tx: Tx) {
  return tx.$extendTables<Tables>();
}

/** What a handler reads from the request context. */
export interface PeopleContext {
  readonly audit: {
    record(event: {
      readonly action: PeopleAuditAction | 'party.person.created';
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
    read(event: { readonly action: PeopleAuditAction; readonly entityId: string }): Promise<void>;
  };
  readonly requestId: string;
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<string> };
  readonly session: { readonly userId: string; readonly email: () => Promise<string> };
  /** The platform's approval service, bound to this request (ADR 0038). */
  readonly workflow: {
    request(input: { definitionKey: string; stepId: string }): Promise<string>;
    decide(
      requestId: string,
      decision:
        | { readonly outcome: 'approve' }
        | { readonly outcome: 'reject'; readonly reasonCode: 'other' },
    ): Promise<ApprovalRequestDetail>;
    withdraw(requestId: string, reasonCode: 'changes_needed'): Promise<ApprovalRequestDetail>;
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

/** A person as the shared record names them. */
export interface PersonLabel {
  readonly name: string | null;
  readonly current: boolean;
}

/** What the platform and other modules pass in. */
export interface PeopleDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** Names by person id from the shared record, through the party module. */
  readonly people: (tx: Tx, ids: readonly string[]) => Promise<ReadonlyMap<string, PersonLabel>>;
  /** The ids of the people whose names hold the words. */
  readonly peopleMatching: (tx: Tx, words: string) => Promise<readonly string[]>;
  /** The caller's own person, or null before they have one. */
  readonly personFor: (tx: Tx, userId: string) => Promise<string | null>;
  /** The caller's own person, made from their account when they have none (ADR 0017). */
  readonly ensurePerson: (
    tx: Tx,
    account: { readonly userId: string; readonly email: string },
  ) => Promise<{ readonly personId: string; readonly created: boolean }>;
  /** Members by membership id, by the name on their own person record. */
  readonly memberNames: (
    tx: Tx,
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** The active members who may run a vacancy, and those who may sit on a panel. */
  readonly leads: (tx: Tx) => Promise<readonly Named[]>;
  readonly scorers: (tx: Tx) => Promise<readonly Named[]>;
  /**
   * The forms a job may ask candidates to answer, through the forms module.
   * Only a published form for signed-in people that is open qualifies,
   * because only a signed-in answer says who answered.
   */
  readonly forms: {
    readonly options: (tx: Tx) => Promise<readonly Named[]>;
    readonly takes: (tx: Tx, formId: string) => Promise<boolean>;
    readonly title: (tx: Tx, formId: string) => Promise<string | null>;
    /** The form's newest published questions. */
    readonly questions: (tx: Tx, formId: string) => Promise<FormDefinition | null>;
    /** The person's latest answers to the form, by response id. */
    readonly latestResponse: (tx: Tx, formId: string, personId: string) => Promise<string | null>;
    /** One response's answers, with the questions as they were when it was sent. */
    readonly response: (
      tx: Tx,
      responseId: string,
    ) => Promise<{ readonly definition: FormDefinition; readonly answers: Answers } | null>;
  };
  /** Queues the email that tells a candidate there is news. */
  readonly queueNotice: (
    tx: Tx,
    noticeId: string,
    by: { readonly requestId: string; readonly membershipId: string },
  ) => Promise<void>;
  /** A referee's link, and the email that carries it (ADR 0095). */
  readonly referees: {
    /** A new link in the transaction's tenant, and the hash of its key to keep. */
    readonly newLink: (tx: Tx) => Promise<{
      readonly hash: Buffer;
      readonly address: string;
      readonly organisation: string;
    }>;
    /** Sends the email, or refuses the request where it cannot be sent. */
    readonly send: (to: string, email: PersonEmail, requestId: string) => Promise<void>;
  };
  /** Keeps the next version of the module's configuration (rule 10). */
  readonly recordConfig: (
    tx: Tx,
    authorId: string,
    entityType: string,
    entityId: string,
    changes: unknown,
  ) => Promise<void>;
  /** The clock, for tests; the server's own time otherwise. */
  readonly now?: () => Date;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: PeopleContext;
  readonly input: I;
}

export const iso = (time: Date): string => time.toISOString();

export const isoOrNull = (time: Date | null): string | null => (time === null ? null : iso(time));

export const unique = (ids: readonly string[]): string[] => [...new Set(ids)];

/** The caller's tenant, for a row being added. */
export const tenant = <Db, Table extends keyof Db>(eb: ExpressionBuilder<Db, Table>) =>
  eb.fn<string>('app.current_tenant_id', []);

/** Rows on one page of a list. */
export const PAGE = 50;

/** Where a page ends: the time it is ordered by, and the row's id. */
export interface After {
  readonly at: string;
  readonly id: string;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export const encodeCursor = ({ at, id }: After): string =>
  Buffer.from(`${at}|${id}`, 'utf8').toString('base64url');

/** The place a cursor names, null for none, or undefined for one this module did not write. */
export function decodeCursor(cursor: string | undefined): After | null | undefined {
  if (cursor === undefined) return null;
  const [at = '', id = '', ...rest] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (rest.length > 0 || !UUID.test(id)) return undefined;
  return /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(at) ? { at, id } : undefined;
}

/**
 * A stored time to the millisecond, as a cursor carries it: Postgres keeps
 * microseconds, so a page ordered by the bare column would repeat its last row.
 */
export function toMillisecond<Db, Table extends keyof Db>(
  eb: ExpressionBuilder<Db, Table>,
  column: StringReference<Db, Table>,
) {
  return eb.fn<Date>('date_trunc', [eb.val('milliseconds'), column]);
}

/** Rows before a cursor, in a list ordered newest first to the millisecond and then by id. */
export function beforeMoment<Db, Table extends keyof Db>(
  eb: ExpressionBuilder<Db, Table>,
  column: StringReference<Db, Table>,
  id: StringReference<Db, Table>,
  after: After,
) {
  const time = toMillisecond(eb, column);
  const at = new Date(after.at);
  return eb.or([
    eb(time, '<', at),
    eb.and([eb(time, '=', at), eb(eb.ref(id), '>', after.id as never)]),
  ]);
}

/** The constraint a database error names, if it names one. */
export function constraintOf(error: unknown): string | undefined {
  const found = (error as { constraint?: unknown } | null)?.constraint;
  return typeof found === 'string' ? found : undefined;
}

/** The helpers every handler file builds from the dependencies. */
export function helpers(deps: PeopleDependencies) {
  const refuse = (code: PeopleRefusal): Error => deps.refuse(409, peopleRefusals[code]);
  /** A refusal at one field of the body. */
  const field = (name: string, code: PeopleRefusal): Error =>
    deps.refuse(400, peopleRefusals[code], [
      { field: `body.${name}`, message: peopleRefusals[code] },
    ]);
  const place = (cursor: string | undefined): After | null => {
    const after = decodeCursor(cursor);
    if (after === undefined) throw deps.refuse(400, peopleRefusals.page);
    return after;
  };
  const now = (): Date => deps.now?.() ?? new Date();
  const personOf = (names: ReadonlyMap<string, PersonLabel>, personId: string): Person => ({
    personId,
    name: names.get(personId)?.name ?? null,
    current: names.get(personId)?.current ?? false,
  });
  return { refuse, field, place, now, personOf };
}

/** A member who has left, or who has no name of their own. */
export const NO_NAME = 'Someone who has left';

/** The tenant's time zone and currency. */
export async function tenantOf(tx: Tx): Promise<{ timeZone: string; currency: string }> {
  const row = await peopleDb(tx)
    .selectFrom('app.tenant')
    .select(['timezone', 'base_currency'])
    .executeTakeFirstOrThrow();
  return { timeZone: row.timezone, currency: row.base_currency };
}
