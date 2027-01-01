// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the passport handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from the platform.

import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/passport';
import type { FieldProblem } from '@pixel-scientists/domain/platform';

import type { PassportAuditAction, PassportMessage } from '../contracts/index.ts';
import type { OrganisationOnRecord } from './other.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** The file columns a link is checked against and a file is shown by (ADR 0030). */
type FileTables = {
  'app.file': {
    id: string;
    name: string;
    content_type: string;
    size_bytes: string;
    sha256: Buffer | null;
    created_by: string;
    created_at: Date;
    scan_state: string;
    linked_at: Date | null;
    erased_at: Date | null;
    job_output: boolean;
  };
};

type Tables = Pick<DB, keyof DB> & FileTables;

/** The transaction typed to the passport tables and the files they link. */
export function passportDb(tx: Tx) {
  return tx.$extendTables<Tables>();
}

export type PassportDb = ReturnType<typeof passportDb>;

/** What a handler reads from the request context. */
export interface PassportContext {
  readonly audit: {
    record(event: {
      /** The second is party's own, for somebody added to the shared record from here. */
      readonly action: PassportAuditAction | 'party.person.created';
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
      readonly subjectPartyId?: string;
    }): Promise<void>;
    /** Record a sensitive read. */
    read(entity: {
      readonly action: PassportAuditAction;
      readonly entityId: string;
    }): Promise<void>;
  };
  readonly membership: { readonly id: string };
  readonly requestId: string;
}

/** A person as the shared record names them. */
export interface PersonLabel {
  /** Null for a person with no name on record, as an erased one has none. */
  readonly name: string | null;
  /** False once the record is merged into another or erased. */
  readonly current: boolean;
}

export interface NewPerson {
  readonly givenName: string;
  readonly familyName: string;
  readonly email: string;
}

/** What the platform passes in. */
export interface PassportDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** Names by person id from the shared record, through the party module. An id with no person is left out. */
  readonly people: (
    tx: Tx,
    personIds: readonly string[],
  ) => Promise<ReadonlyMap<string, PersonLabel>>;
  /** Adds somebody to the shared record; null when that address is on record already. */
  readonly addPerson: (tx: Tx, person: NewPerson, membershipId: string) => Promise<string | null>;
  /** Members' names by membership id; null for one with no name on record. */
  readonly members: (
    tx: Tx,
    membershipIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** Organisations' names by id from the shared record. An id with no organisation is left out. */
  readonly organisations: (
    tx: Tx,
    organisationIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string>>;
  /** An organisation's name and registered numbers from the shared record, or null when it is not there. */
  readonly organisationOnRecord: (
    tx: Tx,
    organisationId: string,
  ) => Promise<OrganisationOnRecord | null>;
  /** The organisation that made an application, or null for one that is a draft or not there. */
  readonly applicationOrganisation: (tx: Tx, applicationId: string) => Promise<string | null>;
  /**
   * What an applicant's own application is for, whether or not it has been
   * sent. Null when it is made in somebody's own name or has been withdrawn.
   */
  readonly applicationForProfile: (
    tx: Tx,
    applicationId: string,
  ) => Promise<{ readonly organisationId: string; readonly title: string } | null>;
  /** Counts one try at a code by a member, and refuses when there have been too many. */
  readonly countCode: (membershipId: string) => Promise<void>;
  /** Queues the copy of one shared document's file into the funder's workspace. */
  readonly queueCopy: (
    tx: Tx,
    documentId: string,
    by: { readonly membershipId: string; readonly requestId: string },
  ) => Promise<void>;
  /** Today's date, `YYYY-MM-DD`, in the tenant's time zone. */
  readonly today: (tx: Tx) => Promise<string>;
  /** The currency the tenant gives its totals in. */
  readonly currency: (tx: Tx) => Promise<string>;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: PassportContext;
  readonly input: I;
}

const UNIQUE_VIOLATION = '23505';

/** The constraint or index a row broke by being there already, or null for any other failure. */
export function takenBy(error: unknown): string | null {
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === UNIQUE_VIOLATION && typeof constraint === 'string' ? constraint : null;
}

export const iso = (time: Date): string => time.toISOString();
export const isoOrNull = (time: Date | null): string | null => (time === null ? null : iso(time));
/** An amount in minor units, which pg reads as text. */
export const minor = (value: string | number | bigint): number => Number(value);
export const minorOrNull = (value: string | number | bigint | null): number | null =>
  value === null ? null : Number(value);
export const blank = (value: string): string | null => (value === '' ? null : value);

/** A problem with one field of the request's body. */
export function fieldProblem(deps: Pick<PassportDependencies, 'refuse'>) {
  return (name: string, message: PassportMessage): Error =>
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
    if ((before[column] ?? null) === (value ?? null)) continue;
    changes[`${table}.${column}`] = kept.includes(column)
      ? { before: before[column] ?? null, after: value }
      : {};
  }
  return changes;
}

/**
 * What personal or long text said before, for the record's own history (ADR
 * 0141): only what changed, and had words.
 */
export function earlierWords(
  table: string,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  columns: readonly string[],
): Record<string, string> {
  return Object.fromEntries(
    columns.flatMap((column) => {
      const said = before[column];
      return typeof said === 'string' && said !== after[column]
        ? [[`${table}.${column}`, said]]
        : [];
    }),
  );
}

/** `date` moved by whole months, to the last day of the month where it has no such day. */
export function addMonths(date: string, months: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0));
  const wanted = Math.min(day, last.getUTCDate());
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), wanted))
    .toISOString()
    .slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
