// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The staff response routes' handlers: list, count, read, find by reference,
// and mark or unmark spam. Answers leave only through the staff projection of
// the version the response pinned (rule 7), so aggregate-only answers never
// reach staff. Reading one response, however it was found, is a sensitive
// read and writes `forms.response.viewed` in the request's transaction, with
// the respondent's party as its subject when there is one (ADR 0027). Marking
// takes the response's row lock first, writes nothing when the mark would not
// change, and otherwise writes its event with the reason code and no answer.
// Code never marks a response itself (rule 9). Following a response up works
// the same way, and gives it only to someone who can read responses. What a
// note says never reaches an audit value.

import { projectedAnswers } from '@pixel-scientists/domain/api';
import { answersSchema, formDefinitionSchema } from '@pixel-scientists/domain/forms';
import type { MemberName } from '@pixel-scientists/domain/notes';
import { messages } from '@pixel-scientists/domain/platform';

import {
  formsMessages,
  type FollowUpInput,
  type FollowUpState,
  type FormResponse,
  type PlaceInput,
  type PlaceState,
  type ResponseNote,
  type ResponseRoute,
  type ResponseSummary,
  type SpamReason,
  type WatchChoice,
} from '../../contracts/index.ts';
import { tokenHash } from '../public/hash.ts';
import { decodeCursor, encodeCursor } from '../staff/forms.ts';
import {
  responseRefusals,
  type Args,
  type DetailRow,
  type Filters,
  type FormFacts,
  type ResponseDependencies,
  type SummaryRow,
  type Respondent,
} from './context.ts';

const PAGE_SIZE = 50;

export interface TotalsQuery {
  readonly formVersionId?: string;
  readonly submittedFrom?: string;
  readonly submittedTo?: string;
  readonly route?: ResponseRoute;
}

export interface Query extends TotalsQuery {
  readonly view: 'received' | 'without_check' | 'spam';
  readonly followUp?: FollowUpState;
  readonly place?: PlaceState;
  readonly assigned?: 'me' | 'nobody';
  readonly cursor?: string;
}

const time = (value: string | undefined): Date | undefined =>
  value === undefined ? undefined : new Date(value);

export const filtersOf = (query: TotalsQuery): Filters => ({
  formVersionId: query.formVersionId,
  submittedFrom: time(query.submittedFrom),
  submittedTo: time(query.submittedTo),
  route: query.route,
});

type Names = ReadonlyMap<string, string | null>;

const memberOf = (names: Names, membershipId: string): MemberName => ({
  membershipId,
  name: names.get(membershipId) ?? null,
});

export function toSummary(row: SummaryRow, names: Names): ResponseSummary {
  return {
    id: row.id,
    formId: row.formId,
    formVersionId: row.formVersionId,
    version: row.version,
    route: row.route,
    personId: row.personId,
    submittedAt: row.submittedAt.toISOString(),
    sentWithoutCheck: row.sentWithoutCheck,
    spamReason: row.spamReason,
    place: row.place,
    followUp: row.followUp,
    assignedTo: row.assignedTo === null ? null : memberOf(names, row.assignedTo),
    followedUpAt: row.followedUpAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toResponse(row: DetailRow, names: Names, respondent: Respondent | null): FormResponse {
  const definition = formDefinitionSchema.safeParse(row.definition);
  const answers = answersSchema.safeParse(row.answers);
  // The errors are not passed on: they could repeat a stored value.
  if (!definition.success || !answers.success) throw new Error('A stored response does not parse.');
  return {
    ...toSummary(row, names),
    respondent,
    definition: definition.data,
    answers: projectedAnswers(definition.data, answers.data, 'staff'),
  };
}

/** Who signed in to send each of the responses, by response id. */
export async function respondentsOf<Tx>(
  deps: Pick<ResponseDependencies<Tx>, 'respondents'>,
  tx: Tx,
  membershipId: string,
  rows: readonly SummaryRow[],
): Promise<ReadonlyMap<string, Respondent>> {
  const signedIn = rows.flatMap(({ id, personId }) =>
    personId === null ? [] : [{ id, personId }],
  );
  return signedIn.length === 0 ? new Map() : deps.respondents(tx, membershipId, signedIn);
}

export function staffResponseHandlers<Tx>(deps: ResponseDependencies<Tx>) {
  async function read(tx: Tx, responseId: string, lock = false): Promise<DetailRow> {
    return (await deps.store(tx).find(responseId, lock)) ?? Promise.reject(deps.notFound());
  }

  async function formOf(tx: Tx, formId: string): Promise<FormFacts> {
    return (await deps.store(tx).form(formId)) ?? Promise.reject(deps.notFound());
  }

  const namesFor = (tx: Tx, rows: readonly SummaryRow[]) =>
    deps.memberNames(
      tx,
      rows.flatMap(({ assignedTo }) => (assignedTo === null ? [] : [assignedTo])),
    );

  /** The response as staff read it, recorded as a sensitive read. */
  async function viewed(
    { tx, context }: Pick<Args<Tx, unknown>, 'tx' | 'context'>,
    row: DetailRow,
  ) {
    await context.audit.read({
      action: 'forms.response.viewed',
      entityId: row.id,
      ...(row.personId === null ? {} : { subjectPartyId: row.personId }),
    });
    const known = await respondentsOf(deps, tx, context.membership.id, [row]);
    return toResponse(row, await namesFor(tx, [row]), known.get(row.id) ?? null);
  }

  async function listResponses({
    tx,
    context,
    input,
  }: Args<Tx, { params: { formId: string }; query: Query }>) {
    const { formId } = input.params;
    const { view, followUp, place, assigned, cursor } = input.query;
    const after = cursor === undefined ? null : decodeCursor(cursor);
    if (after === undefined) throw deps.refuse(400, responseRefusals.cursor);
    await formOf(tx, formId);
    const rows = await deps.store(tx).list(
      formId,
      {
        view,
        followUp,
        place,
        ...(assigned === undefined
          ? {}
          : { assignedTo: assigned === 'me' ? context.membership.id : null }),
      },
      filtersOf(input.query),
      after === null ? null : { submittedAt: after.updatedAt, id: after.id },
      PAGE_SIZE + 1,
    );
    const page = rows.slice(0, PAGE_SIZE);
    const last = page.at(-1);
    const names = await namesFor(tx, page);
    return {
      responses: page.map((row) => toSummary(row, names)),
      nextCursor:
        rows.length > PAGE_SIZE && last !== undefined
          ? encodeCursor({ updatedAt: last.submittedAt, id: last.id })
          : null,
    };
  }

  async function getResponseTotals({
    tx,
    input,
  }: Args<Tx, { params: { formId: string }; query: TotalsQuery }>) {
    const form = await formOf(tx, input.params.formId);
    const totals = await deps.store(tx).totals(input.params.formId, filtersOf(input.query));
    return {
      ...totals,
      responseLimit: form.responseLimit,
      places: form.responseLimit === null ? null : form.places,
      followUp: form.followUp ? totals.followUp : null,
    };
  }

  async function getResponse(args: Args<Tx, { params: { responseId: string } }>) {
    return viewed(args, await read(args.tx, args.input.params.responseId));
  }

  async function findResponseByReference(args: Args<Tx, { body: { reference: string } }>) {
    if (deps.hashKey === undefined) throw deps.notFound();
    const found = await deps
      .store(args.tx)
      .findByToken(await tokenHash(deps.hashKey, args.input.body.reference));
    if (found === undefined) throw deps.notFound();
    return viewed(args, found);
  }

  /** Sets or clears the spam mark; a request that would change nothing writes nothing. */
  async function mark(
    { tx, context }: Pick<Args<Tx, unknown>, 'tx' | 'context'>,
    responseId: string,
    reason: SpamReason | null,
  ): Promise<ResponseSummary> {
    const found = await read(tx, responseId, true);
    if (found.spamReason !== reason) {
      await deps.store(tx).setSpam(responseId, reason, context.membership.id);
      await context.audit.record({
        action: reason === null ? 'forms.response.unmarked_spam' : 'forms.response.marked_spam',
        entityId: responseId,
        changes: { 'forms.response.spam_reason': { before: found.spamReason, after: reason } },
        ...(found.personId === null ? {} : { subjectPartyId: found.personId }),
      });
    }
    const after = { ...found, spamReason: reason, updatedAt: await changedAt(tx, responseId) };
    return toSummary(after, await namesFor(tx, [after]));
  }

  const markResponseSpam = (
    args: Args<Tx, { params: { responseId: string }; body: { reason: SpamReason } }>,
  ) => mark(args, args.input.params.responseId, args.input.body.reason);

  const unmarkResponseSpam = (args: Args<Tx, { params: { responseId: string } }>) =>
    mark(args, args.input.params.responseId, null);

  /** When the response last changed, once a change to it is written. */
  const changedAt = async (tx: Tx, responseId: string) => (await read(tx, responseId)).updatedAt;

  /** Replaces how far staff have got and who has it; a request that would change nothing writes nothing. */
  async function followUpResponse({
    tx,
    context,
    input,
  }: Args<Tx, { params: { responseId: string }; body: FollowUpInput }>): Promise<ResponseSummary> {
    const { followUp, assignedTo } = input.body;
    const found = await read(tx, input.params.responseId, true);
    if (found.followUp === followUp && found.assignedTo === assignedTo) {
      return toSummary(found, await namesFor(tx, [found]));
    }
    if (assignedTo !== null && assignedTo !== found.assignedTo) {
      if (!(await deps.responseReaders(tx)).includes(assignedTo)) {
        throw deps.refuse(400, messages.fixFields, [
          { field: 'body.assignedTo', message: formsMessages.assignee },
        ]);
      }
    }
    const followedUpAt = await deps
      .store(tx)
      .setFollowUp(found.id, input.body, context.membership.id);
    await context.audit.record({
      action: 'forms.response.followed_up',
      entityId: found.id,
      changes: {
        ...(found.followUp === followUp
          ? {}
          : { 'forms.response.follow_up': { before: found.followUp, after: followUp } }),
        ...(found.assignedTo === assignedTo
          ? {}
          : { 'forms.response.assigned_to': { before: found.assignedTo, after: assignedTo } }),
      },
      ...(found.personId === null ? {} : { subjectPartyId: found.personId }),
    });
    const updatedAt = await changedAt(tx, found.id);
    const after = { ...found, followUp, assignedTo, followedUpAt, updatedAt };
    return toSummary(after, await namesFor(tx, [after]));
  }

  /**
   * Gives the response one of the form's places, or records that it was given
   * up. Somebody given a place is told by email.
   */
  async function setResponsePlace({
    tx,
    context,
    input,
  }: Args<Tx, { params: { responseId: string }; body: PlaceInput }>): Promise<ResponseSummary> {
    const { place } = input.body;
    const found = await read(tx, input.params.responseId, true);
    if (found.place !== place) {
      const by = context.membership.id;
      const outcome = await deps.store(tx).setPlace(found.id, place, by);
      if (outcome === 'full') throw deps.refuse(409, formsMessages.placesTaken);
      if (outcome === 'answered') throw deps.refuse(409, formsMessages.placeElsewhere);
      await context.audit.record({
        action: 'forms.response.place_changed',
        entityId: found.id,
        changes: { 'forms.response.place': { before: found.place, after: place } },
        ...(found.personId === null ? {} : { subjectPartyId: found.personId }),
      });
      if (place === 'held' && found.personId !== null) {
        await deps.queuePlace?.(tx, found.id, { requestId: context.requestId, membershipId: by });
      }
    }
    const after = { ...found, place, updatedAt: await changedAt(tx, found.id) };
    return toSummary(after, await namesFor(tx, [after]));
  }

  async function notesOf(tx: Tx, responseId: string): Promise<ResponseNote[]> {
    const notes = await deps.store(tx).notes(responseId);
    const names = await deps.memberNames(
      tx,
      notes.map(({ authorId }) => authorId),
    );
    return notes.map(({ id, body, authorId, createdAt }) => ({
      id,
      body,
      author: memberOf(names, authorId),
      createdAt: createdAt.toISOString(),
    }));
  }

  async function listResponseNotes({ tx, input }: Args<Tx, { params: { responseId: string } }>) {
    const { id } = await read(tx, input.params.responseId);
    const readers = await deps.responseReaders(tx);
    const names = await deps.memberNames(tx, readers);
    return {
      notes: await notesOf(tx, id),
      assignable: readers
        .map((membershipId) => memberOf(names, membershipId))
        .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')),
    };
  }

  /** What a repeat of adding a note answers: the note the first one made. */
  async function replayNote({
    tx,
    input,
    id,
  }: Args<Tx, { params: { responseId: string } }> & { readonly id: string }) {
    const found = (await notesOf(tx, input.params.responseId)).find((note) => note.id === id);
    if (found === undefined) throw deps.notFound();
    return found;
  }

  async function addResponseNote(
    args: Args<Tx, { params: { responseId: string }; body: { body: string } }>,
  ): Promise<ResponseNote> {
    const { tx, context, input } = args;
    const found = await read(tx, input.params.responseId);
    const id = await deps.store(tx).addNote(found.id, input.body.body, context.membership.id);
    if (id === null) throw deps.refuse(409, responseRefusals.erased);
    await context.audit.record({
      action: 'forms.response_note.added',
      entityId: id,
      changes: {
        'forms.response_note.response_id': { after: found.id },
        'forms.response_note.body': {},
      },
      ...(found.personId === null ? {} : { subjectPartyId: found.personId }),
    });
    return replayNote({ ...args, id });
  }

  async function getFormWatch({ tx, context, input }: Args<Tx, { params: { formId: string } }>) {
    const { formId } = input.params;
    await formOf(tx, formId);
    const watching = await deps.store(tx).watch(formId, context.membership.id);
    return {
      howOften: watching.howOften ?? ('off' as const),
      updatedAt: watching.updatedAt.toISOString(),
    };
  }

  async function setFormWatch({
    tx,
    context,
    input,
  }: Args<Tx, { params: { formId: string }; body: { howOften: WatchChoice } }>) {
    const { formId } = input.params;
    const { howOften } = input.body;
    await formOf(tx, formId);
    const store = deps.store(tx);
    await store.setWatch(formId, context.membership.id, howOften === 'off' ? null : howOften);
    const { updatedAt } = await store.watch(formId, context.membership.id);
    return { howOften, updatedAt: updatedAt.toISOString() };
  }

  async function getFollowUpsWaiting({ tx, context }: Args<Tx, unknown>) {
    const rows = await deps.store(tx).waiting(context.membership.id);
    const free = await deps.store(tx).freePlaces();
    const counted = (all: readonly { readonly formId: string; readonly count: number }[]) => {
      const forms = all.filter(({ count }) => count > 0).sort((a, b) => b.count - a.count);
      const most = forms[0]?.formId ?? null;
      return {
        count: forms.reduce((sum, { count }) => sum + count, 0),
        formId: forms.length === 1 ? most : null,
        mostFormId: most,
      };
    };
    return {
      mine: counted(rows.map(({ formId, mine }) => ({ formId, count: mine }))),
      nobodys: counted(rows.map(({ formId, nobodys }) => ({ formId, count: nobodys }))),
      places: counted(free.map(({ formId, places }) => ({ formId, count: places }))),
    };
  }

  return {
    getFollowUpsWaiting,
    followUpResponse,
    setResponsePlace,
    listResponseNotes,
    addResponseNote,
    replayNote,
    getFormWatch,
    setFormWatch,
    listResponses,
    getResponseTotals,
    getResponse,
    findResponseByReference,
    markResponseSpam,
    unmarkResponseSpam,
  };
}
