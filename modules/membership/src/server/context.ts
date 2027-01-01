// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the membership handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from other modules.

import {
  funderToday,
  type AuditChanges,
  type ExpressionBuilder,
  type StringReference,
  type Transaction,
} from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/membership';
import type { FileRefusal, FileType, FileView } from '@pixel-scientists/domain/files';
import type { Answers, FormDefinition } from '@pixel-scientists/domain/forms';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import type { ApprovalRequestDetail } from '@pixel-scientists/domain/workflow';
import type { AttendanceStatus } from '@pixel-scientists/engage/contracts';

import {
  membershipRefusals,
  type MemberEventInput,
  type MembershipAuditAction,
  type MembershipRefusal,
  type Named,
  type NewMemberPerson,
  type PartyKind,
} from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** The platform's own rows the module reads: its currency, its files and its approvals (ADR 0038). */
type PlatformTables = {
  'app.tenant': { id: string; base_currency: string; timezone: string };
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
  };
};

/** The columns that hold a day. Compared and written as `YYYY-MM-DD`, and read through a cast to text. */
type DayColumn =
  | 'closes_on'
  | 'covers_from'
  | 'covers_to'
  | 'done_on'
  | 'due_on'
  | 'ended_on'
  | 'ends_on'
  | 'joined_on'
  | 'paid_on'
  | 'reply_by'
  | 'returned_on'
  | 'settled_on'
  | 'starts_on';

/** Whole minor units, which the database keeps in a bigint and reads as text. */
type MinorColumn = 'amount_minor' | 'price_minor' | 'joining_minor';

type Typed<Table> = {
  [Column in keyof Table]: Column extends DayColumn
    ? null extends Table[Column]
      ? string | null
      : string
    : Column extends MinorColumn
      ? string | number
      : Table[Column];
};

type Tables = { [Table in keyof DB]: Typed<DB[Table]> } & PlatformTables;

/** The transaction typed to the membership tables. */
export function membershipDb(tx: Tx) {
  return tx.$extendTables<Tables>();
}

/** What a certificate of membership says, for the platform to set as a PDF. */
export interface Certificate {
  readonly name: string;
  readonly grade: string;
  readonly number: string | null;
  readonly postNominals: string;
  readonly joinedOn: string | null;
  /** The last day of their term, or null for life. */
  readonly endsOn: string | null;
  readonly words: string;
  readonly signer: string;
  /** The day it was made. */
  readonly madeOn: string;
}

/** What a handler reads from the request context. */
export interface MembershipContext {
  readonly audit: {
    record(event: {
      readonly action: MembershipAuditAction | 'party.person.created';
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
    read(event: {
      readonly action: MembershipAuditAction;
      readonly entityId: string;
    }): Promise<void>;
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

/** A person or an organisation as the shared record names them. */
export interface PartyLabel {
  readonly name: string | null;
  readonly current: boolean;
}

/** An event in the record Communications keeps, with how many have a place. */
export interface SharedEvent {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly startsOn: string;
  readonly endsOn: string | null;
  readonly place: string;
  readonly description: string;
  readonly capacity: number | null;
  readonly cancelled: boolean;
  readonly taken: number;
  readonly updatedAt: Date;
}

export type SharedEventInput = Pick<
  MemberEventInput,
  'title' | 'kind' | 'startsOn' | 'endsOn' | 'place' | 'description' | 'capacity'
>;

/** What the platform and other modules pass in. */
export interface MembershipDependencies {
  /** Sets a certificate as a PDF in the organisation's name, or null where the typeface lacks a letter of it. */
  readonly certificatePdf: (
    tx: Tx,
    certificate: Certificate,
  ) => Promise<{
    readonly type: 'application/pdf';
    readonly body: Uint8Array;
    readonly headers: Readonly<Record<string, string>>;
  } | null>;
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** Names by id from the shared record, through the party module. */
  readonly people: (tx: Tx, ids: readonly string[]) => Promise<ReadonlyMap<string, PartyLabel>>;
  readonly organisations: (
    tx: Tx,
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, PartyLabel>>;
  /** The ids of the people and organisations whose names hold the words. */
  readonly partiesMatching: (tx: Tx, words: string) => Promise<readonly string[]>;
  /** The one person each email address belongs to, in lower case. */
  readonly peopleByEmail: (
    tx: Tx,
    emails: readonly string[],
  ) => Promise<ReadonlyMap<string, string>>;
  /** Everyone of one kind with one of these names, in lower case. */
  readonly partiesNamed: (
    tx: Tx,
    kind: PartyKind,
    names: readonly string[],
  ) => Promise<ReadonlyMap<string, readonly string[]>>;
  /** Whether the caller may add people to the shared record. */
  readonly mayAddPeople: (context: MembershipContext) => boolean;
  /**
   * Adds people to the shared record, each address once, and answers with the
   * id of each, less any whose address somebody of another name has already.
   */
  readonly addPeople: (
    tx: Tx,
    context: MembershipContext,
    people: readonly NewMemberPerson[],
  ) => Promise<ReadonlyMap<NewMemberPerson, string>>;
  /** Who the shared record says is a contact of which organisation now. */
  readonly contactsOf: (
    tx: Tx,
    organisationIds: readonly string[],
  ) => Promise<ReadonlyMap<string, readonly string[]>>;
  readonly isContact: (tx: Tx, personId: string, organisationId: string) => Promise<boolean>;
  /** The organisations a person is a contact of now. */
  readonly organisationsOf: (tx: Tx, personId: string) => Promise<readonly Named[]>;
  readonly emailOf: (tx: Tx, personId: string) => Promise<string | null>;
  /** The caller's own person, or null before they have one. */
  readonly personFor: (tx: Tx, userId: string) => Promise<string | null>;
  /** The caller's own person, made from their account when they have none (ADR 0017). */
  readonly ensurePerson: (
    tx: Tx,
    account: { readonly userId: string; readonly email: string },
  ) => Promise<{ readonly personId: string; readonly created: boolean }>;
  /** Staff by membership id, by the name on their own person record. */
  readonly memberNames: (
    tx: Tx,
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** The forms a grade may ask people to answer: published, open and answered signed in. */
  readonly forms: {
    readonly options: (tx: Tx) => Promise<readonly Named[]>;
    readonly takes: (tx: Tx, formId: string) => Promise<boolean>;
    /** The person's latest answers to the form, by response id. */
    readonly latestResponse: (tx: Tx, formId: string, personId: string) => Promise<string | null>;
    /** One response's answers, with the questions as they were when it was sent. */
    readonly response: (
      tx: Tx,
      responseId: string,
    ) => Promise<{ readonly definition: FormDefinition; readonly answers: Answers } | null>;
  };
  /** The shared record of events and who came, through the engage module. */
  readonly events: {
    /** The events among `ids`, soonest first. */
    readonly read: (tx: Tx, ids: readonly string[]) => Promise<readonly SharedEvent[]>;
    /** One event held until the request ends, so two people cannot take the last place. */
    readonly hold: (tx: Tx, id: string) => Promise<SharedEvent | null>;
    readonly create: (tx: Tx, by: string, input: SharedEventInput) => Promise<string>;
    readonly change: (tx: Tx, by: string, id: string, input: SharedEventInput) => Promise<void>;
    readonly cancel: (tx: Tx, by: string, id: string) => Promise<void>;
    readonly add: (
      tx: Tx,
      by: string,
      place: {
        readonly eventId: string;
        readonly personId: string;
        readonly organisationId: string | null;
      },
    ) => Promise<string>;
    readonly remove: (tx: Tx, attendeeId: string) => Promise<void>;
    readonly record: (
      tx: Tx,
      by: string,
      attendeeIds: readonly string[],
      status: AttendanceStatus,
    ) => Promise<void>;
    readonly attendance: (
      tx: Tx,
      attendeeIds: readonly string[],
    ) => Promise<ReadonlyMap<string, AttendanceStatus>>;
    /** When what is recorded of any of these people last changed, or null where there are none. */
    readonly attendanceChangedAt: (tx: Tx, attendeeIds: readonly string[]) => Promise<Date | null>;
  };
  /** Queues the email a notice row stands for. */
  readonly queueNotice: (
    tx: Tx,
    noticeId: string,
    by: { readonly requestId: string; readonly membershipId: string },
  ) => Promise<void>;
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
  readonly context: MembershipContext;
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
  return /^\d{4}-\d\d-\d\d(?:T[\d:.]+Z)?$/.test(at) ? { at, id } : undefined;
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

/** Rows past a cursor, in a list ordered by a moment to the millisecond and then by id. */
export function pastMoment<Db, Table extends keyof Db>(
  eb: ExpressionBuilder<Db, Table>,
  column: StringReference<Db, Table>,
  id: StringReference<Db, Table>,
  after: After,
  order: 'newest' | 'oldest',
) {
  const time = toMillisecond(eb, column);
  const at = new Date(after.at);
  return eb.or([
    eb(time, order === 'newest' ? '<' : '>', at),
    eb.and([eb(time, '=', at), eb(eb.ref(id), '>', after.id as never)]),
  ]);
}

/** Rows past a cursor, in a list ordered by a day and then by id. */
export function pastDay<Db, Table extends keyof Db>(
  eb: ExpressionBuilder<Db, Table>,
  column: StringReference<Db, Table>,
  id: StringReference<Db, Table>,
  after: After,
  order: 'newest' | 'oldest',
) {
  const day = eb.ref(column);
  const at = after.at.slice(0, 10) as never;
  return eb.or([
    eb(day, order === 'newest' ? '<' : '>', at),
    eb.and([eb(day, '=', at), eb(eb.ref(id), '>', after.id as never)]),
  ]);
}

/** One page of rows read one past its end. */
export function paged<Row>(rows: readonly Row[], cursor: (row: Row) => After) {
  const items = rows.slice(0, PAGE);
  const last = items.at(-1);
  return {
    items,
    nextCursor: rows.length > PAGE && last !== undefined ? encodeCursor(cursor(last)) : null,
  };
}

/** The constraint a database error names, if it names one. */
export function constraintOf(error: unknown): string | undefined {
  const found = (error as { constraint?: unknown } | null)?.constraint;
  return typeof found === 'string' ? found : undefined;
}

/**
 * Lines for one field of an audit event, such as each price that changed.
 * The log keeps a list of 20 at most (packages/db audit), so more are run
 * together and none is lost.
 */
export const auditLines = (lines: readonly string[]): string | readonly string[] =>
  lines.length > 20 ? lines.join(', ') : lines;

/** The helpers every handler file builds from the dependencies. */
export function helpers(deps: MembershipDependencies) {
  const refuse = (code: MembershipRefusal): Error => deps.refuse(409, membershipRefusals[code]);
  /** A refusal at one field of the body. */
  const field = (name: string, code: MembershipRefusal): Error =>
    deps.refuse(400, membershipRefusals[code], [
      { field: `body.${name}`, message: membershipRefusals[code] },
    ]);
  const place = (cursor: string | undefined): After | null => {
    const after = decodeCursor(cursor);
    if (after === undefined) throw deps.refuse(400, membershipRefusals.page);
    return after;
  };
  const now = (): Date => deps.now?.() ?? new Date();
  /** Today where the organisation is. */
  const today = (tx: Tx): Promise<string> => funderToday(tx, now());
  return { refuse, field, place, now, today };
}

/** The organisation's own currency, which only a request may read: the worker takes it from the settings. */
export async function currencyOf(tx: Tx): Promise<string> {
  const row = await membershipDb(tx)
    .selectFrom('app.tenant')
    .select('base_currency')
    .executeTakeFirstOrThrow();
  return row.base_currency;
}
