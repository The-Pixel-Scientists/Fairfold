// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the engage handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from other modules.

import type { AuditChanges, Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/engage';
import type { ConsentPurposeDefinition, FieldProblem } from '@pixel-scientists/domain/platform';
import type { ConsentPurpose, MayContact, MessageKind } from '@pixel-scientists/party/contracts';

import type { Audience, AudienceOptions, EngageAuditAction } from '../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

type Tables = Omit<DB, never> & { 'app.tenant_module': { module: string; enabled: boolean } };

/** The transaction typed to the engage tables. */
export function engageDb(tx: Tx) {
  return tx.$extendTables<Tables>();
}

export type EngageDb = ReturnType<typeof engageDb>;

/** What a handler reads from the request context. */
export interface EngageContext {
  readonly audit: {
    record(event: {
      readonly action: EngageAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
    }): Promise<void>;
  };
  readonly membership: { readonly id: string };
  /** The request's id, which a job it queues carries for tracing. */
  readonly requestId: string;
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

export const iso = (time: Date): string => time.toISOString();
