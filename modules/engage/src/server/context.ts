// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the engage handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from other modules.

import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/engage';
import type { FileRefusal, FileType, FileView } from '@pixel-scientists/domain/files';
import type { ConsentPurposeDefinition, FieldProblem } from '@pixel-scientists/domain/platform';
import type { ConsentPurpose, MayContact, MessageKind } from '@pixel-scientists/party/contracts';

import type { Audience, AudienceOptions, EngageAuditAction } from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

type Tables = Omit<DB, never> & {
  'app.tenant_module': { module: string; enabled: boolean };
  /** The columns a story's picture is checked against (ADR 0030). */
  'app.file': {
    id: string;
    name: string;
    content_type: string;
    size_bytes: string;
    created_by: string;
    created_at: Date;
    scan_state: string;
    linked_at: Date | null;
    erased_at: Date | null;
  };
};

/** The transaction typed to the engage tables. */
export function engageDb(tx: Tx) {
  return tx.$extendTables<Tables>();
}

export type EngageDb = ReturnType<typeof engageDb>;

/**
 * What a change touched, for an audit event. Words are kept beside the event,
 * where the record's own history shows them and the log does not (ADR 0141).
 * Ids say nothing to a reader, so they are named without a value.
 */
export function changesTo(
  table: string,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  { words = [], ids = [] }: { words?: readonly string[]; ids?: readonly string[] },
) {
  const changed = Object.keys(after).filter((column) => before[column] !== after[column]);
  return {
    changes: Object.fromEntries(
      changed.map((column) => [
        `${table}.${column}`,
        words.includes(column) || ids.includes(column)
          ? {}
          : { before: before[column] ?? null, after: after[column] ?? null },
      ]),
    ),
    earlier: Object.fromEntries(
      changed.flatMap((column) => {
        const said = before[column];
        return words.includes(column) && typeof said === 'string'
          ? [[`${table}.${column}`, said]]
          : [];
      }),
    ),
  };
}

/** What a handler reads from the request context. */
export interface EngageContext {
  readonly audit: {
    record(event: {
      readonly action: EngageAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
  };
  readonly membership: { readonly id: string };
  /** The request's id, which a job it queues carries for tracing. */
  readonly requestId: string;
  /** The file service, bound to the request's transaction: for a story's pictures. */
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

/**
 * Who a mailing could go to, read through party's and crm's servers (ADR
 * 0016). Neither answer decides who is contacted: the send path asks party
 * about each person at the moment of sending.
 */
export interface Audiences {
  /** The lists and segments there are to choose from. */
  options(tx: Tx): Promise<Omit<AudienceOptions, 'forms' | 'purposes'>>;
  /** The funder's consent purposes, archived ones included, in the order people see them. */
  purposes(tx: Tx): Promise<readonly ConsentPurposeDefinition[]>;
  /**
   * The people in the audience, each once: everyone who agreed to the
   * purpose, or the people on the list or in the segment with the current
   * contacts of its organisations. It stops soon after `enough`, so more
   * than `enough` means too many. Null when the list or segment is gone.
   */
  people(
    tx: Tx,
    audience: Audience,
    purpose: ConsentPurpose,
    enough: number,
  ): Promise<readonly string[] | null>;
}

/**
 * The forms a mailing may ask people to answer, read through the forms
 * module's tables by the API (ADR 0016). Only a published form of this
 * funder that takes signed-in answers qualifies, because only a signed-in
 * answer says who answered. All of it reads as nothing while forms is off.
 */
export interface FormInvitations {
  /** The forms a mailing may ask about now, by title. */
  options(tx: Tx): Promise<readonly { readonly id: string; readonly name: string }[]>;
  /** Whether a mailing may ask people to answer this form now. */
  takes(tx: Tx, formId: string): Promise<boolean>;
  /** The form's title, or null when it cannot be read. */
  title(tx: Tx, formId: string): Promise<string | null>;
  /** Of these people, those who have sent the form a signed-in response. */
  answered(tx: Tx, formId: string, personIds: readonly string[]): Promise<ReadonlySet<string>>;
}

/** A person as the shared record names them. */
export interface PersonLabel {
  /** Null for a person with no name on record, as an erased one has none. */
  readonly name: string | null;
  /** False once the record is merged into another or erased. */
  readonly current: boolean;
}

/** Which released awards the public page would list, for the grants module to find. */
export interface AwardFilter {
  /** Whether awards to people are listed at all. */
  readonly individuals: boolean;
  /** The first day that counts, as YYYY-MM-DD. Null for every one. */
  readonly from: string | null;
  readonly only?: readonly string[];
  readonly except?: readonly string[];
  readonly search?: string;
}

/** The funder's released awards, through the grants module (ADR 0016). */
export interface ReleasedAwards {
  /** Whether the grants tool is on for this funder. */
  on(tx: Tx): Promise<boolean>;
  count(tx: Tx, filter: AwardFilter): Promise<number>;
  list(
    tx: Tx,
    filter: AwardFilter,
    page: { readonly skip: number; readonly limit: number },
  ): Promise<
    readonly {
      readonly applicationId: string;
      /** Null for an award to a person. */
      readonly recipient: string | null;
      readonly programme: string;
      readonly round: string;
      readonly awardedOn: string;
      readonly amountMinor: number | null;
      readonly currency: string | null;
    }[]
  >;
}

/** What the link to the mailing service needs from the platform (ADR 0131). */
export interface ServiceParts {
  /** Whether anyone can sign in, as on the hosted demo. Nobody's real account may be linked there. */
  readonly demo: boolean;
  /**
   * Seals the key for one link. Missing where the server has no secret to
   * seal it with, or none to record an unsubscribe with.
   */
  readonly seal:
    | ((
        place: { readonly tenantId: string; readonly linkId: string },
        key: string,
      ) => { readonly sealed: Buffer; readonly keyVersion: number })
    | undefined;
  readonly newId: () => string;
  /** Queues the worker's next piece of work on the link, in the request's transaction. */
  readonly queue: (
    tx: Tx,
    context: EngageContext,
    work: { readonly linkId: string; readonly task: 'refresh' | 'sync' },
  ) => Promise<void>;
}

/** What the platform passes in. */
export interface EngageDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  readonly audiences: Audiences;
  readonly forms: FormInvitations;
  /** Party's may-contact check for many people at once, for an estimate (ADR 0033). */
  readonly mayContactEach: (
    tx: Tx,
    input: {
      readonly personIds: readonly string[];
      readonly channel: 'email';
      readonly message: MessageKind;
    },
  ) => Promise<ReadonlyMap<string, MayContact>>;
  /** When each of these people last agreed to the purpose by email, for those who agree to it now. */
  readonly agreedAt: (
    tx: Tx,
    personIds: readonly string[],
    purpose: string,
  ) => Promise<ReadonlyMap<string, Date>>;
  /**
   * Names by person id from the shared record, through the party module
   * (ADR 0016). An id the tenant has no person for is left out.
   */
  readonly people: (
    tx: Tx,
    personIds: readonly string[],
  ) => Promise<ReadonlyMap<string, PersonLabel>>;
  /**
   * Organisation names by id from the shared record, with whether each is
   * still current, through the party module. An id the tenant has no
   * organisation for is left out.
   */
  readonly organisations: (
    tx: Tx,
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, { readonly name: string; readonly current: boolean }>>;
  /** The funder's programmes, through the grants module, for an event to belong to. */
  readonly programmes: (tx: Tx) => Promise<readonly { id: string; title: string }[]>;
  /**
   * The funder's registration forms, through the forms module, for an
   * event to take sign-ups with. An archived form is still named, so an
   * event linked to one shows it.
   */
  readonly registrationForms: (
    tx: Tx,
  ) => Promise<readonly { id: string; title: string; archived: boolean }[]>;
  /**
   * Who sent a registration form: the people who signed in and submitted a
   * response, each once, and how many submitted without signing in.
   */
  readonly registrants: (
    tx: Tx,
    formId: string,
  ) => Promise<{ readonly people: readonly string[]; readonly anonymous: number }>;
  readonly awards: ReleasedAwards;
  /** Where the public page is on the funder's portal. */
  readonly publicAddress: (tx: Tx) => Promise<string>;
  /** The funder's own time zone. */
  readonly timeZone: (tx: Tx) => Promise<string>;
  /** Whether this server is set up to send marketing email: both secrets are set. */
  readonly canSend: boolean;
  /** Queues the worker's send job for the mailing, in the request's transaction. */
  readonly queueSend: (
    tx: Tx,
    mailingId: string,
    by: {
      readonly membershipId: string;
      readonly requestId: string;
      /** For a mailing sent later, when the job starts. */
      readonly startAfter?: Date;
    },
  ) => Promise<void>;
  /** The link to the funder's mailing service (ADR 0131). */
  readonly service: ServiceParts;
  /** The clock, for tests; the server's own time otherwise. */
  readonly now?: () => Date;
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: EngageContext;
  readonly input: I;
}

export interface StoryParams {
  readonly params: { readonly storyId: string };
}

export interface PictureParams {
  readonly params: { readonly storyId: string; readonly pictureId: string };
}

export interface AwardParams {
  readonly params: { readonly applicationId: string };
}

export interface ConsentParams {
  readonly params: { readonly storyId: string; readonly consentId: string };
}

export interface EventParams {
  readonly params: { readonly eventId: string };
}

export interface AttendeeParams {
  readonly params: { readonly eventId: string; readonly attendeeId: string };
}

export interface MailingParams {
  readonly params: { readonly mailingId: string };
}

export interface StoryRow {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly state: string;
  readonly published_at: Date | null;
  readonly withdrawn_at: Date | null;
  readonly withdrawal_reason: string | null;
  readonly created_at: Date;
  readonly updated_at: Date;
}

export interface ConsentRow {
  readonly id: string;
  readonly story_id: string;
  readonly person_id: string;
  readonly given_on: string | Date;
  readonly given_how: string;
  readonly covers_pictures: boolean;
  readonly withdrawn_on: string | Date | null;
  readonly withdrawal_reason: string | null;
}

export const iso = (time: Date): string => time.toISOString();
