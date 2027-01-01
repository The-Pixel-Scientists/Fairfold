// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the response handlers read from the platform (ADR 0016). The module
// never imports from the API or the database package: the API passes in a
// store bound to the request's transaction, and the problems it sends.
// Nothing here takes a tenant id, and the acting member or person always
// comes from the context, never from a request.

import type { Answers, FormDefinition } from '@pixel-scientists/domain/forms';
import type { AuditAction, FieldProblem } from '@pixel-scientists/domain/platform';

import type {
  FollowUpInput,
  FollowUpState,
  FormsAuditAction,
  FormState,
  PlaceInput,
  PlaceState,
  ResponseRoute,
  SpamReason,
  TrendUnit,
} from '../../contracts/index.ts';

/** A submitted response without its answers. */
export interface SummaryRow {
  readonly id: string;
  readonly formId: string;
  readonly formVersionId: string;
  readonly version: number;
  readonly route: ResponseRoute;
  readonly personId: string | null;
  readonly submittedAt: Date;
  /** An anonymous response stored with no proof. */
  readonly sentWithoutCheck: boolean;
  readonly spamReason: SpamReason | null;
  readonly place: PlaceState;
  readonly followUp: FollowUpState;
  /** The membership of whoever has it. */
  readonly assignedTo: string | null;
  readonly followedUpAt: Date | null;
  readonly updatedAt: Date;
}

/** A submitted response with the pinned version's definition and the answers as stored. */
export interface DetailRow extends SummaryRow {
  readonly definition: unknown;
  readonly answers: unknown;
}

export interface Filters {
  readonly formVersionId?: string;
  readonly submittedFrom?: Date;
  readonly submittedTo?: Date;
  readonly route?: ResponseRoute;
}

/** Which of a form's responses a list shows, besides the filters. */
export interface ListView {
  readonly view: 'received' | 'without_check' | 'spam';
  readonly followUp?: FollowUpState;
  /** The waiting list comes in the order it formed. */
  readonly place?: PlaceState;
  /** A membership's own responses, or null for those nobody has. */
  readonly assignedTo?: string | null;
}

export interface Places {
  readonly held: number;
  readonly waiting: number;
  readonly givenUp: number;
}

/** The settings of a form that its responses' pages need. */
export interface FormFacts {
  readonly responseLimit: number | null;
  readonly followUp: boolean;
  /** Where its places stand, spam aside. */
  readonly places: Places;
}

export interface Totals {
  readonly received: number;
  readonly signedIn: number;
  readonly anonymous: number;
  readonly sentWithoutCheck: number;
  readonly spam: number;
  /** Of the received ones. */
  readonly followUp: { readonly new: number; readonly inHand: number; readonly done: number };
}

/** The days, in the funder's time zone, that a form's responses span, as `YYYY-MM-DD`. */
export interface Span {
  readonly first: string;
  readonly last: string;
}

export interface WaitingRow {
  readonly formId: string;
  readonly mine: number;
  readonly nobodys: number;
}

/** A form with a place free that somebody is waiting for. */
export interface FreePlaces {
  readonly formId: string;
  /** How many of those waiting there is room for. */
  readonly places: number;
}

export interface NoteRow {
  readonly id: string;
  readonly body: string;
  readonly authorId: string;
  readonly createdAt: Date;
}

/** Where a page starts: just after this response in the list's order. */
export interface After {
  readonly submittedAt: Date;
  readonly id: string;
}

/** A published form for people who sign in, that has opened and is not archived, with the version they would answer. */
export interface OpenForm {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly closesAt: Date | null;
  readonly closedMessage: string;
  readonly state: FormState;
  /** Whether a response sent now joins the waiting list. */
  readonly waitingList: boolean;
  readonly oneEach: boolean;
  readonly sendReceipt: boolean;
  readonly formVersionId: string;
  readonly definition: unknown;
}

export interface SignedInVersion {
  readonly id: string;
  readonly definition: unknown;
}

export interface DraftRow {
  readonly formVersionId: string;
  readonly definition: unknown;
  readonly answers: unknown;
  readonly updatedAt: Date;
}

export interface OwnSummary {
  readonly id: string;
  readonly formId: string;
  readonly formTitle: string;
  readonly submittedAt: Date;
  /** Null where the form has no limit on its places. */
  readonly place: PlaceState | null;
}

export interface OwnDetail extends OwnSummary {
  readonly formVersionId: string;
  readonly definition: unknown;
  readonly answers: unknown;
}

export interface Receipt {
  readonly responseId: string;
  readonly submittedAt: Date;
  readonly confirmationMessage: string;
  readonly place: PlaceState;
  readonly emailed: boolean;
}

/** What `submit` answers: the response, or why the form took no more while the request ran. */
export type Submitted =
  { readonly code: 'ok'; readonly responseId: string } | { readonly code: 'full' | 'answered' };

/**
 * The response routes' reads and writes, bound to one request's transaction
 * and tenant. Every method reads and writes only the caller's tenant, so a
 * row of another tenant is not there. A person's methods take the person the
 * handler found from the session. Ids and times that a row records come from
 * the database, and only submitted responses are ever returned to staff.
 */
export interface ResponseStore {
  form(formId: string): Promise<FormFacts | undefined>;
  /** Newest first, `limit` of them; `view` is which of the form's responses to show. */
  list(
    formId: string,
    view: ListView,
    filters: Filters,
    after: After | null,
    limit: number,
  ): Promise<SummaryRow[]>;
  totals(formId: string, filters: Filters): Promise<Totals>;
  /** The days the received responses that match span, or null for none. */
  span(formId: string, filters: Filters): Promise<Span | null>;
  /** The received responses that match, by the first day of the unit each came in, days with none left out. */
  trend(formId: string, filters: Filters, unit: TrendUnit): Promise<ReadonlyMap<string, number>>;
  /** The newest `limit` responses that match and are not marked as spam, with their answers as stored. */
  received(formId: string, filters: Filters, limit: number): Promise<DetailRow[]>;
  find(responseId: string, lock?: boolean): Promise<DetailRow | undefined>;
  /** The submitted anonymous response whose token's keyed hash this is, if the token is live. */
  findByToken(tokenHash: Buffer): Promise<DetailRow | undefined>;
  /** Sets or clears the spam mark, by `actor`'s membership. */
  setSpam(responseId: string, reason: SpamReason | null, actor: string): Promise<void>;
  /** Sets how far staff have got and who has it; answers the time the database gave the change. */
  setFollowUp(responseId: string, change: FollowUpInput, actor: string): Promise<Date>;
  /**
   * Gives the response a place or takes it back, by `actor`'s membership; `full` where there is
   * none to give, `answered` where they have answered again since on a form that takes one each.
   */
  setPlace(
    responseId: string,
    place: PlaceInput['place'],
    actor: string,
  ): Promise<'ok' | 'full' | 'answered'>;
  /** The forms in use with a place free that somebody waits for. */
  freePlaces(): Promise<readonly FreePlaces[]>;
  /** The responses still to follow up that the member has, and that nobody has, by form. */
  waiting(membershipId: string): Promise<readonly WaitingRow[]>;
  /** The oldest first. */
  notes(responseId: string): Promise<NoteRow[]>;
  /** The new note's id, or null where the person who answered has been erased. */
  addNote(responseId: string, body: string, actor: string): Promise<string | null>;
  /** How often the member hears about the form, or null where they do not, and when they last chose. */
  watch(
    formId: string,
    membershipId: string,
  ): Promise<{ readonly howOften: 'soon' | 'daily' | null; readonly updatedAt: Date }>;
  setWatch(formId: string, membershipId: string, howOften: 'soon' | 'daily' | null): Promise<void>;

  /** The person this account is, if it has one here. */
  personFor(userId: string): Promise<string | null>;
  openForm(formId: string): Promise<OpenForm | undefined>;
  /** The version, if it is a published version of the form taking signed-in answers. */
  signedInVersion(formId: string, versionId: string): Promise<SignedInVersion | undefined>;
  draft(formId: string, personId: string): Promise<DraftRow | undefined>;
  /** When the person's draft was last saved, holding it still until the transaction ends. Null for none. */
  lockDraft(formId: string, personId: string): Promise<Date | null>;
  /** The person's one draft of the form, made or moved to the version. */
  saveDraft(
    formId: string,
    personId: string,
    versionId: string,
    answers: unknown,
    actor: string,
  ): Promise<DraftRow>;
  /** Makes the person's draft, or a new row, a submitted response pinned to the version. */
  submit(
    formId: string,
    personId: string,
    versionId: string,
    answers: unknown,
    actor: string,
  ): Promise<Submitted>;
  /** The person's submitted response to the form that is not marked as spam or given up, the newest. */
  answered(formId: string, personId: string): Promise<string | null>;
  receipt(responseId: string, personId: string): Promise<Receipt | undefined>;
  own(personId: string, after: After | null, limit: number): Promise<OwnSummary[]>;
  ownOne(responseId: string, personId: string): Promise<OwnDetail | undefined>;
}

/** Who signed in to send a response, as their own record has them now. */
export interface Respondent {
  readonly name: string | null;
  readonly email: string | null;
}

export interface ResponseDependencies<Tx> {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A request the caller can fix or retry, in words that show nothing they sent. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  /** The form-changed problem (409), for a version that is not one the form takes. */
  readonly formChanged: () => Error;
  /** The problem (409) for answers based on a draft that has been saved again since. */
  readonly draftChanged: () => Error;
  /** The problem for a form that takes nothing from the caller now. */
  readonly cannotAnswer: (why: 'closed' | 'full' | 'answered') => Error;
  readonly store: (tx: Tx) => ResponseStore;
  /** The key that hashes respondent tokens: the one the public routes used to store them. */
  readonly hashKey: Uint8Array | undefined;
  /** The person for an account, made from its own details if there is none; `created` tells the handler to audit it. */
  readonly ensurePerson: (
    tx: Tx,
    account: { readonly userId: string; readonly email: string },
  ) => Promise<{ readonly personId: string; readonly created: boolean }>;
  /**
   * Who signed in to send each response, by response id. One the member may
   * not be told, such as a candidate they shortlist without names, is left out.
   */
  readonly respondents: (
    tx: Tx,
    membershipId: string,
    responses: readonly { readonly id: string; readonly personId: string }[],
  ) => Promise<ReadonlyMap<string, Respondent>>;
  /** The names of members, by membership id. */
  readonly memberNames: (
    tx: Tx,
    membershipIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** The active members a response may be given to: those who can read responses. */
  readonly responseReaders: (tx: Tx) => Promise<readonly string[]>;
  /** Queues the email saying a response is in, in the same transaction. Left out, none is sent. */
  readonly queueReceipt?: (
    tx: Tx,
    responseId: string,
    by: { readonly requestId: string; readonly membershipId: string },
  ) => Promise<void>;
  /** Queues the email saying they have a place, in the same transaction. Left out, none is sent. */
  readonly queuePlace?: (
    tx: Tx,
    responseId: string,
    by: { readonly requestId: string; readonly membershipId: string },
  ) => Promise<void>;
  /**
   * Saves the answers to questions that are the funder's own fields on people
   * to the person who answered (forms/saves.ts). Left out, nothing is saved.
   */
  readonly saveAnswers?: (
    tx: Tx,
    audit: ResponseContext['audit'],
    personId: string,
    definition: FormDefinition,
    answers: Answers,
  ) => Promise<void>;
}

/** What a handler reads from the request context. */
export interface ResponseContext {
  readonly audit: {
    record(event: {
      readonly action: FormsAuditAction | AuditAction;
      readonly entityId: string;
      readonly changes?: Readonly<Record<string, { before?: unknown; after?: unknown }>>;
      readonly subjectPartyId?: string;
    }): Promise<void>;
    read(entity: {
      readonly action: FormsAuditAction;
      readonly entityId: string;
      readonly subjectPartyId?: string;
    }): Promise<void>;
  };
  readonly requestId: string;
  readonly membership: { readonly id: string };
  readonly session: { readonly userId: string; readonly email: () => Promise<string> };
}

export interface Args<Tx, I> {
  readonly tx: Tx;
  readonly context: ResponseContext;
  readonly input: I;
}

export const responseRefusals = {
  cursor: 'This page of responses is not available. Go back to the first page.',
  erased:
    'The person who sent this response has been erased, so nothing more can be added about them.',
  noFiles: 'Files cannot be attached to this form yet. Remove the answer to this question.',
} as const;
