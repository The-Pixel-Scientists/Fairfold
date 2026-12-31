// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the volunteers handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from other modules.

import type {
  AuditChanges,
  ExpressionBuilder,
  StringReference,
  Transaction,
} from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/volunteers';
import type { FileRefusal, FileType, FileView } from '@pixel-scientists/domain/files';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import type { ApprovalRequestDetail } from '@pixel-scientists/domain/workflow';

import {
  volunteersRefusals,
  type Named,
  type NewVolunteerPerson,
  type Person,
  type VolunteersAuditAction,
  type VolunteersRefusal,
} from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** The platform's own rows the module reads: its day, its currency and its approvals (ADR 0038). */
type PlatformTables = {
  'app.tenant': { id: string; timezone: string; base_currency: string };
  'app.membership': { tenant_id: string; id: string; user_id: string };
  'app.approval_request': {
    tenant_id: string;
    id: string;
    status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
    requested_by: string;
    requested_at: Date;
    required_approvals: number;
  };
  'app.file': {
    id: string;
    name: string;
    content_type: string;
    size_bytes: string;
    created_at: Date;
    erased_at: Date | null;
  };
  'app.approval_decision': {
    tenant_id: string;
    request_id: string;
    decided_by: string;
    outcome: 'approve' | 'reject';
  };
};

/** The columns that hold a day. Compared and written as `YYYY-MM-DD`, and read through a cast to text. */
type DayColumn =
  | 'back_on'
  | 'closes_on'
  | 'day'
  | 'ended_on'
  | 'expires_on'
  | 'given_on'
  | 'left_on'
  | 'paid_on'
  | 'seen_on'
  | 'since_on'
  | 'spent_on'
  | 'started_on'
  | 'worked_on';

type WithDays<Table> = {
  [Column in keyof Table]: Column extends DayColumn
    ? null extends Table[Column]
      ? string | null
      : string
    : Table[Column];
};

type Tables = { [Table in keyof DB]: WithDays<DB[Table]> } & PlatformTables;

/** The transaction typed to the volunteers tables. */
export function volunteersDb(tx: Tx) {
  return tx.$extendTables<Tables>();
}

export type VolunteersDb = ReturnType<typeof volunteersDb>;

/** What a handler reads from the request context. */
export interface VolunteersContext {
  readonly audit: {
    record(event: {
      readonly action: VolunteersAuditAction | 'party.person.created';
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
  };
  readonly requestId: string;
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<string> };
  readonly session: { readonly userId: string; readonly email: () => Promise<string> };
  /** The platform's approval service, bound to this request (ADR 0038). */
  readonly workflow: {
    request(input: {
      definitionKey: string;
      stepId: string;
      subjectPartyId?: string;
    }): Promise<string>;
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
export interface VolunteersDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** Names by person id from the shared record, through the party module. */
  readonly people: (tx: Tx, ids: readonly string[]) => Promise<ReadonlyMap<string, PersonLabel>>;
  /** The ids of the people whose names hold the words. */
  readonly peopleMatching: (tx: Tx, words: string) => Promise<readonly string[]>;
  /** The one person each email address belongs to, in lower case. */
  readonly peopleByEmail: (
    tx: Tx,
    emails: readonly string[],
  ) => Promise<ReadonlyMap<string, string>>;
  /** Everyone with one of these names, in lower case. */
  readonly peopleNamed: (
    tx: Tx,
    names: readonly string[],
  ) => Promise<ReadonlyMap<string, readonly string[]>>;
  /** Whether the caller may add people to the shared record. */
  readonly mayAddPeople: (context: VolunteersContext) => boolean;
  /**
   * Adds people to the shared record, each address once, and answers with the
   * id of each, less any whose address somebody of another name has already.
   */
  readonly addPeople: (
    tx: Tx,
    context: VolunteersContext,
    people: readonly NewVolunteerPerson[],
  ) => Promise<ReadonlyMap<NewVolunteerPerson, string>>;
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
  /** The active members who may work with volunteers, to choose who looks after a role. */
  readonly leads: (tx: Tx) => Promise<readonly Named[]>;
  /**
   * The forms a role may ask applicants to answer, through the forms module.
   * Only a published form for signed-in people that is open qualifies,
   * because only a signed-in answer says who answered.
   */
  readonly forms: {
    readonly options: (tx: Tx) => Promise<readonly Named[]>;
    readonly takes: (tx: Tx, formId: string) => Promise<boolean>;
    readonly title: (tx: Tx, formId: string) => Promise<string | null>;
    /** The person's latest answers to the form, by response id. */
    readonly latestResponse: (tx: Tx, formId: string, personId: string) => Promise<string | null>;
  };
  /** Queues the email a notice row is for. */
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
  readonly context: VolunteersContext;
  readonly input: I;
}

export const iso = (time: Date): string => time.toISOString();

export const unique = (ids: readonly string[]): string[] => [...new Set(ids)];

/** Rows on one page of a list. */
export const PAGE = 50;

/** Where a page ends: the value it is ordered by, and the row's id. */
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
  return /^\d{4}-\d\d-\d\d(?:T[\d:.]+Z)?$/.test(at) || UUID.test(at) ? { at, id } : undefined;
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

/** Rows after a cursor, in a list ordered by a time to the millisecond and then by id. */
export function pastMoment<Db, Table extends keyof Db>(
  eb: ExpressionBuilder<Db, Table>,
  column: StringReference<Db, Table>,
  id: StringReference<Db, Table>,
  direction: '<' | '>',
  after: After,
) {
  const time = toMillisecond(eb, column);
  const at = new Date(after.at);
  return eb.or([
    eb(time, direction, at),
    eb.and([eb(time, '=', at), eb(eb.ref(id), '>', after.id as never)]),
  ]);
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
export function helpers(deps: VolunteersDependencies) {
  const refuse = (code: VolunteersRefusal): Error => deps.refuse(409, volunteersRefusals[code]);
  /** A refusal at one field of the body. */
  const field = (name: string, code: VolunteersRefusal): Error =>
    deps.refuse(400, volunteersRefusals[code], [
      { field: `body.${name}`, message: volunteersRefusals[code] },
    ]);
  const place = (cursor: string | undefined): After | null => {
    const after = decodeCursor(cursor);
    if (after === undefined) throw deps.refuse(400, volunteersRefusals.page);
    return after;
  };
  const now = (): Date => deps.now?.() ?? new Date();
  /** The names behind some rows. One whose record has been cleared names nobody. */
  const namesOf = (tx: Tx, rows: readonly { readonly person_id: string | null }[]) =>
    deps.people(tx, unique(rows.flatMap((row) => row.person_id ?? [])));
  const personOf = (names: ReadonlyMap<string, PersonLabel>, personId: string | null): Person => {
    const found = personId === null ? undefined : names.get(personId);
    return { personId, name: found?.name ?? null, current: found?.current ?? false };
  };
  return { refuse, field, place, now, namesOf, personOf };
}

/** The tenant's time zone and currency. */
export async function tenantOf(tx: Tx): Promise<{ timeZone: string; currency: string }> {
  const row = await volunteersDb(tx)
    .selectFrom('app.tenant')
    .select(['timezone', 'base_currency'])
    .executeTakeFirstOrThrow();
  return { timeZone: row.timezone, currency: row.base_currency };
}
