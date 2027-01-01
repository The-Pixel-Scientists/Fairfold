// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the governance handlers read from the platform (ADR 0016). The
// module never imports from the API: the API passes in what a handler needs
// from the request and from the platform.

import { searchKey } from '@pixel-scientists/domain/platform';
import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/governance';
import type { FileRefusal, FileType, FileView } from '@pixel-scientists/domain/files';
import type { FieldProblem, Permission } from '@pixel-scientists/domain/platform';

import type {
  DelegatedAction,
  GovernanceAuditAction,
  GovernanceMessage,
} from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

/** A table with these date columns as text, and these as text or null. */
type Dated<T, Always extends keyof T, Sometimes extends keyof T = never> = Omit<
  T,
  Always | Sometimes
> &
  Record<Always, string> &
  Record<Sometimes, string | null>;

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
  | 'governance.risk'
  | 'governance.risk_rating'
  | 'governance.policy'
  | 'governance.policy_version'
  | 'governance.incident'
  | 'governance.incident_notice'
  | 'governance.interest_confirmation'
  | 'governance.proposal'
> & {
  'governance.proposal': Dated<DB['governance.proposal'], 'closes_on', 'reminded_on'>;
  'governance.risk': Dated<DB['governance.risk'], 'identified_on', 'next_review_on' | 'closed_on'>;
  'governance.risk_rating': Dated<DB['governance.risk_rating'], 'rated_on'>;
  'governance.policy': Dated<DB['governance.policy'], never, 'next_review_on' | 'retired_on'>;
  'governance.policy_version': Dated<
    DB['governance.policy_version'],
    never,
    'approved_on' | 'effective_on'
  >;
  'governance.incident': Dated<
    DB['governance.incident'],
    'happened_on' | 'reported_on',
    'closed_on'
  >;
  'governance.incident_notice': Dated<DB['governance.incident_notice'], 'told_on'>;
  'governance.interest_confirmation': Dated<DB['governance.interest_confirmation'], 'confirmed_on'>;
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
  /** What a policy's file is checked against (ADR 0030). */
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
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
    /** Record a sensitive read. */
    read(entity: {
      readonly action: GovernanceAuditAction;
      readonly entityId: string;
    }): Promise<void>;
  };
  readonly membership: { readonly id: string };
}

/** The context of a route that looks up who the caller is. */
export interface PersonalContext extends GovernanceContext {
  readonly requestId: string;
  readonly session: { readonly userId: string; readonly email: () => Promise<string> };
}

/** The context of a route that keeps or sends a file. */
export interface FilesContext extends PersonalContext {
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
  /** Runs once the request's transaction has committed; a failure there answers the request. */
  afterCommit(work: () => Promise<void>): void;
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

/** An active member of the tenant, for a list to choose from or to ask. */
export interface MemberLabel {
  readonly id: string;
  readonly name: string | null;
  readonly staff: boolean;
  readonly trustee: boolean;
}

/** What letting a trustee in needs of the platform: accounts, roles and one email. */
export interface TrusteeAccounts {
  /** The person the caller's own account belongs to, made on first use. */
  readonly ownPerson: (tx: Tx, context: PersonalContext) => Promise<string>;
  /** The active membership of the person's account, if their record has one. */
  readonly membershipOf: (tx: Tx, personId: string) => Promise<string | null>;
  /** People's addresses on the shared record. */
  readonly emails: (
    tx: Tx,
    personIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** Add the trustee role to a membership, or take it away, keeping its other roles. */
  readonly setRole: (
    tx: Tx,
    context: PersonalContext,
    membershipId: string,
    holds: boolean,
  ) => Promise<void>;
  /** Send the invitation, or refuse where it cannot be sent. */
  readonly invite: (tx: Tx, context: PersonalContext, to: string, token: string) => Promise<void>;
}

/** Told that a proposal has been put to them, or reminded that they have not answered it. */
export type ProposalEmailKind = 'opened' | 'reminder';

/** What a comment is on. */
export interface CommentedRecord {
  readonly about: 'meeting' | 'proposal';
  readonly recordId: string;
}

/** Whom to tell about one: a member of staff by their membership, or a trustee by their person. */
export interface CommentReader {
  readonly to: 'staff' | 'trustee';
  readonly id: string;
}

/** What the platform passes in. */
export interface GovernanceDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** The tenant's teams, archived ones included, through the platform (ADR 0016). */
  readonly teams: (tx: Tx) => Promise<readonly TeamName[]>;
  /** The roles the organisation has made itself, which it may give authority to as it does a shipped one (#1186). */
  readonly ownRoles: (tx: Tx) => Promise<readonly { readonly id: string; readonly name: string }[]>;
  /** What each of these roles may approve, with the organisation's own changes to its roles. */
  readonly approvesByRole: (
    tx: Tx,
    roles: readonly string[],
  ) => Promise<ReadonlyMap<string, readonly DelegatedAction[]>>;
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
  /** Names by membership id, null for a member with none on record. */
  readonly memberNames: (
    tx: Tx,
    membershipIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** Every active member who works in the console or has a trustee's access. */
  readonly members: (tx: Tx) => Promise<readonly MemberLabel[]>;
  /** Which of these tasks are still open, through the platform. */
  readonly openTasks: (tx: Tx, taskIds: readonly string[]) => Promise<ReadonlySet<string>>;
  readonly trustees: TrusteeAccounts;
  /** Queues one email to each of these members about a proposal, for the worker to send. */
  readonly emailAboutProposal: (
    tx: Tx,
    context: PersonalContext,
    proposalId: string,
    personIds: readonly string[],
    kind: ProposalEmailKind,
  ) => Promise<void>;
  /** The active members whose roles give this, by membership. */
  readonly membersWith: (tx: Tx, permission: Permission) => Promise<readonly string[]>;
  /** Queues one email to each reader about a comment, for the worker to send. */
  readonly emailAboutComment: (
    tx: Tx,
    context: PersonalContext,
    record: CommentedRecord,
    readers: readonly CommentReader[],
  ) => Promise<void>;
  /**
   * Tells whoever gave this person a review of an application this
   * organisation is part of that an interest is now declared in it. Left out,
   * nobody is told.
   */
  readonly tellOfReviews?: (
    tx: Tx,
    context: PersonalContext,
    declared: {
      readonly personId: string;
      /** Memberships known to be theirs besides the one on their record. */
      readonly membershipIds: readonly string[];
      readonly organisationId: string;
    },
  ) => Promise<void>;
  /** Today's date, `YYYY-MM-DD`, in the tenant's time zone; UTC's when left out. */
  readonly today?: (tx: Tx) => Promise<string>;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: GovernanceContext;
  readonly input: I;
}

/** A route whose request can also queue an email. */
export type Personal<I> = Args<I> & { readonly context: PersonalContext };

export interface BoardParams {
  readonly params: { readonly boardId: string };
}

/** Today for the tenant, `YYYY-MM-DD`. */
export const todayFor = (deps: GovernanceDependencies, tx: Tx): Promise<string> =>
  deps.today === undefined
    ? Promise.resolve(new Date().toISOString().slice(0, 10))
    : deps.today(tx);

const DAY = 86_400_000;
const time = (date: string) => Date.parse(`${date}T00:00:00Z`);

export const daysBetween = (from: string, to: string): number =>
  Math.round((time(to) - time(from)) / DAY);

export const addDays = (date: string, days: number): string =>
  new Date(time(date) + days * DAY).toISOString().slice(0, 10);

/** One page of what matched, with how many there are. A page past the end reads as the last. */
export function pageOf<T>(rows: readonly T[], size: number, asked: string | undefined) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(Number(asked ?? 1), pages);
  return { shown: rows.slice((page - 1) * size, page * size), total: rows.length, page, pages };
}

/** Whether any of these holds every word of a search, whatever the case. */
export function matches(search: string | undefined, ...texts: readonly (string | null)[]): boolean {
  if (search === undefined || search === '') return true;
  const text = searchKey(texts.join(' '));
  return searchKey(search)
    .split(' ')
    .every((word) => text.includes(word));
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
