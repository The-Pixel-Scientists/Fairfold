// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grantee asking to change their grant from the portal (#242, migration
// 0340), matched with its contracts in apps/api/src/modules.ts. The ask and
// the funder's reply are messages on the application's thread, so they sit
// with the rest of the conversation, and erasing the applicant clears them
// as it clears the thread. The row keeps the kind, the proposal and where
// the ask stands. Staff accept an ask by making a variation of the award,
// which goes through the organisation's approval (ADR 0038), and link it
// here; or they decline it. Either way the grantee gets the reply as a
// message, and the email that says one is waiting. Every change locks the
// application's row first. Audit events hold ids, kinds and states, never
// the words of an ask or a reply.

import type { DB } from '@pixel-scientists/db/generated/grants';
import { formatMoney, type Currency } from '@pixel-scientists/domain/platform';
import { organisationNames, personIdForUser } from '@pixel-scientists/party/server';

import {
  answerVariationRequestSchema,
  variationRequestInputSchema,
  variationRequestKinds,
  variationRequestMessages,
  type AnswerVariationRequest,
  type VariationRequest,
  type VariationRequestKind,
  type VariationRequestList,
  type VariationRequestQueue,
  type VariationRequestState,
} from '../../contracts/index.ts';
import { currentAward, isClosed } from '../award/tables.ts';
import { standingOf } from '../colleagues/standing.ts';
import { applicationCurrency } from '../currency.ts';
import type { MessageDependencies } from '../messages/context.ts';
import { queueNotification } from '../messages/send.ts';
import { ensureThread, threadOf } from '../messages/thread.ts';
import type { NoteArgs } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import { fullName, peopleByMembership } from '../submissions/read.ts';

type Tables = Pick<
  DB,
  'grants.application' | 'grants.variation_request' | 'grants.variation' | 'grants.round'
> & {
  'grants.programme': { id: string; title: string };
};

const requestDb = (tx: Tx) => tx.$extendTables<Tables>();

const UNIQUE_VIOLATION = '23505';
const isDuplicate = (error: unknown) => (error as { code?: unknown }).code === UNIQUE_VIOLATION;

type Mine = { params: { applicationId: string } };
type MineOne = { params: { applicationId: string; requestId: string } };
type Submission = { params: { submissionId: string } };
type SubmissionOne = { params: { submissionId: string; requestId: string } };

/** A day as the grantee reads it: 3 March 2027. */
const longDay = (day: string) =>
  new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00Z`),
  );

/**
 * The words of a message after its first paragraph: the ask or reply as written, without the
 * line that says what it is about. An erased message reads as empty.
 */
const ownWords = (body: string | undefined) => {
  if (body === undefined) return '';
  const at = body.indexOf('\n\n');
  return at === -1 ? '' : body.slice(at + 2);
};

/** The message that carries an ask: what it is about, then the grantee's own words. */
function askMessage(
  input: {
    kind: VariationRequestKind;
    details: string;
    proposedEndOn: string | null;
    proposedAwardMinor: number | null;
  },
  currency: Currency,
) {
  const { label } = variationRequestKinds[input.kind];
  const proposal =
    input.kind === 'time' && input.proposedEndOn !== null
      ? `, to finish by ${longDay(input.proposedEndOn)}`
      : input.kind === 'amount' && input.proposedAwardMinor !== null
        ? `, for an award of ${formatMoney({ amountMinor: input.proposedAwardMinor, currency })}`
        : '';
  return `Asked to change the grant: ${label.toLowerCase()}${proposal}.\n\n${input.details}`;
}

function replyMessage(kind: VariationRequestKind, outcome: 'accepted' | 'declined', reply: string) {
  const label = variationRequestKinds[kind].label.toLowerCase();
  const head =
    outcome === 'accepted'
      ? `We have agreed to your ask to change the grant (${label}).`
      : `We cannot agree to your ask to change the grant (${label}).`;
  return `${head}\n\n${reply}`;
}

export function variationRequestHandlers(deps: MessageDependencies) {
  /** The application's row, locked until the request ends; submitted or withdrawn, never a draft. */
  async function lockApplication(tx: Tx, applicationId: string) {
    const row = await requestDb(tx)
      .selectFrom('grants.application')
      .select(['id', 'status', 'applicant_person_id'])
      .where('id', '=', applicationId)
      .where('status', '<>', 'draft')
      .forNoKeyUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  /** Whether a new ask can be made, and the award it would change. */
  async function grantState(tx: Tx, applicationId: string, status: string) {
    const award = await currentAward(tx, applicationId);
    const currency = await applicationCurrency(tx, applicationId);
    const open =
      status === 'submitted' &&
      award.released &&
      award.awardMinor !== null &&
      !(await isClosed(tx, applicationId));
    return {
      open,
      currency,
      award:
        award.released && award.awardMinor !== null
          ? { amountMinor: award.awardMinor, currency }
          : null,
    };
  }

  async function readList(
    tx: Tx,
    context: NoteArgs<unknown>['context'],
    applicationId: string,
    status: string,
    viewer: { side: 'applicant'; membershipId: string; mayAsk: boolean } | { side: 'staff' },
  ): Promise<VariationRequestList> {
    const rows = await requestDb(tx)
      .selectFrom('grants.variation_request')
      .select((eb) => [
        'id',
        'kind',
        'state',
        'message_id',
        'reply_message_id',
        'proposed_award_minor',
        eb.cast<string | null>('proposed_end_on', 'text').as('proposed_end_on'),
        'requested_by',
        'requested_at',
        'decided_at',
        'variation_id',
      ])
      .where('application_id', '=', applicationId)
      .orderBy('requested_at', 'desc')
      .orderBy('id')
      .execute();
    const state = await grantState(tx, applicationId, status);
    if (rows.length > 0 && viewer.side === 'staff') {
      // The words are messages on the thread, so reading them is a read of the messages.
      await context.audit.read({
        action: 'grants.application.messages_viewed',
        entityId: applicationId,
      });
    }
    const threadId = rows.length === 0 ? undefined : await threadOf(tx, applicationId);
    const thread = threadId === undefined ? undefined : await deps.notes.readThread(tx, threadId);
    const bodies = new Map((thread?.messages ?? []).map((message) => [message.id, message.body]));
    const people = await peopleByMembership(
      tx,
      rows.map((row) => row.requested_by),
    );
    const requests: VariationRequest[] = rows.map((row) => ({
      id: row.id,
      kind: row.kind as VariationRequestKind,
      state: row.state as VariationRequestState,
      details: ownWords(bodies.get(row.message_id)),
      proposedEndOn: row.proposed_end_on,
      proposedAwardMinor:
        row.proposed_award_minor === null ? null : Number(row.proposed_award_minor),
      by:
        viewer.side === 'applicant' && row.requested_by === viewer.membershipId
          ? null
          : fullName(people.get(row.requested_by)),
      requestedAt: new Date(row.requested_at).toISOString(),
      reply: row.reply_message_id === null ? null : ownWords(bodies.get(row.reply_message_id)),
      decidedAt: row.decided_at === null ? null : new Date(row.decided_at).toISOString(),
      variationId: viewer.side === 'staff' ? row.variation_id : null,
    }));
    return {
      open: state.open,
      mayAsk: viewer.side === 'staff' ? true : viewer.mayAsk,
      award: state.award,
      requests,
    };
  }

  /** The session's person and how they stand on the application; a 404 where they do not work on it. */
  async function grantee(tx: Tx, userId: string, applicationId: string) {
    const personId = await personIdForUser(tx, userId);
    const standing = personId === null ? null : await standingOf(tx, applicationId, personId);
    if (personId === null || standing === null) throw deps.notFound();
    return { personId, standing };
  }

  async function listApplicantVariationRequests(
    args: NoteArgs<Mine>,
  ): Promise<VariationRequestList> {
    const { tx, context, input } = args;
    const { standing } = await grantee(tx, context.session.userId, input.params.applicationId);
    const application = await requestDb(tx)
      .selectFrom('grants.application')
      .select(['id', 'status'])
      .where('id', '=', input.params.applicationId)
      .where('status', '<>', 'draft')
      .executeTakeFirst();
    if (application === undefined) throw deps.notFound();
    return readList(tx, context, application.id, application.status, {
      side: 'applicant',
      membershipId: context.membership.id,
      mayAsk: standing.maySubmit,
    });
  }

  async function askForVariation(
    args: NoteArgs<Mine & { body: unknown }>,
  ): Promise<VariationRequestList> {
    const { tx, context, input } = args;
    const ask = variationRequestInputSchema.parse(input.body);
    const application = await lockApplication(tx, input.params.applicationId);
    const { personId, standing } = await grantee(tx, context.session.userId, application.id);
    if (!standing.maySubmit) {
      throw deps.refuse(
        409,
        'Only the applicant, or a colleague they let submit, can ask to change the grant.',
      );
    }
    const state = await grantState(tx, application.id, application.status);
    if (!state.open) throw deps.refuse(409, variationRequestMessages.notOpen);
    const db = requestDb(tx);
    const waiting = await db
      .selectFrom('grants.variation_request')
      .select('id')
      .where('application_id', '=', application.id)
      .where('kind', '=', ask.kind)
      .where('state', '=', 'waiting')
      .executeTakeFirst();
    if (waiting !== undefined) throw deps.refuse(409, variationRequestMessages.waiting);

    const threadId = await ensureThread(tx, deps.notes, application.id);
    const messageId = await deps.notes.addMessage(tx, {
      threadId,
      side: 'applicant',
      body: askMessage(ask, state.currency),
      authorId: personId,
    });
    await context.audit.record({
      action: 'grants.application.message_sent',
      entityId: application.id,
      changes: {
        'app.message.id': { after: messageId },
        'app.message.side': { after: 'applicant' },
      },
    });
    let id: string;
    try {
      ({ id } = await db
        .insertInto('grants.variation_request')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          application_id: application.id,
          kind: ask.kind,
          proposed_end_on: ask.proposedEndOn,
          proposed_award_minor: ask.proposedAwardMinor,
          message_id: messageId,
          requested_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow());
    } catch (error) {
      if (isDuplicate(error)) throw deps.refuse(409, variationRequestMessages.waiting);
      throw error;
    }
    await context.audit.record({
      action: 'grants.application.variation_asked',
      entityId: application.id,
      changes: {
        'grants.variation_request.id': { after: id },
        'grants.variation_request.kind': { after: ask.kind },
      },
    });
    return readList(tx, context, application.id, application.status, {
      side: 'applicant',
      membershipId: context.membership.id,
      mayAsk: standing.maySubmit,
    });
  }

  async function withdrawVariationRequest(args: NoteArgs<MineOne>): Promise<VariationRequestList> {
    const { tx, context, input } = args;
    const application = await lockApplication(tx, input.params.applicationId);
    const { standing } = await grantee(tx, context.session.userId, application.id);
    if (!standing.maySubmit) {
      throw deps.refuse(
        409,
        'Only the applicant, or a colleague they let submit, can withdraw an ask to change the grant.',
      );
    }
    const withdrawn = await requestDb(tx)
      .updateTable('grants.variation_request')
      .set({ state: 'withdrawn' })
      .where('id', '=', input.params.requestId)
      .where('application_id', '=', application.id)
      .where('state', '=', 'waiting')
      .returning('id')
      .executeTakeFirst();
    if (withdrawn === undefined) throw deps.refuse(409, variationRequestMessages.gone);
    await context.audit.record({
      action: 'grants.application.variation_ask_withdrawn',
      entityId: application.id,
      changes: {
        'grants.variation_request.id': { after: withdrawn.id },
        'grants.variation_request.state': { before: 'waiting', after: 'withdrawn' },
      },
    });
    return readList(tx, context, application.id, application.status, {
      side: 'applicant',
      membershipId: context.membership.id,
      mayAsk: standing.maySubmit,
    });
  }

  async function listVariationRequests(args: NoteArgs<Submission>): Promise<VariationRequestList> {
    const { tx, context, input } = args;
    const application = await requestDb(tx)
      .selectFrom('grants.application')
      .select(['id', 'status'])
      .where('id', '=', input.params.submissionId)
      .where('status', '<>', 'draft')
      .executeTakeFirst();
    if (application === undefined) throw deps.notFound();
    return readList(tx, context, application.id, application.status, { side: 'staff' });
  }

  async function answerVariationRequest(
    args: NoteArgs<SubmissionOne & { body: AnswerVariationRequest }>,
  ): Promise<VariationRequestList> {
    const { tx, context, input } = args;
    const answer = answerVariationRequestSchema.parse(input.body);
    const application = await lockApplication(tx, input.params.submissionId);
    const db = requestDb(tx);
    const request = await db
      .selectFrom('grants.variation_request')
      .select(['id', 'kind', 'state'])
      .where('id', '=', input.params.requestId)
      .where('application_id', '=', application.id)
      .executeTakeFirst();
    if (request?.state !== 'waiting') throw deps.refuse(409, variationRequestMessages.gone);
    const variationId = answer.outcome === 'accepted' ? answer.variationId : null;
    if (variationId !== null) {
      const variation = await db
        .selectFrom('grants.variation')
        .select('id')
        .where('id', '=', variationId)
        .where('application_id', '=', application.id)
        .executeTakeFirst();
      if (variation === undefined) throw deps.refuse(409, variationRequestMessages.variationGone);
    }

    const threadId = await ensureThread(tx, deps.notes, application.id);
    const replyId = await deps.notes.addMessage(tx, {
      threadId,
      side: 'staff',
      body: replyMessage(request.kind as VariationRequestKind, answer.outcome, answer.reply),
      authorId: context.membership.id,
    });
    await context.audit.record({
      action: 'grants.application.message_sent',
      entityId: application.id,
      changes: { 'app.message.id': { after: replyId }, 'app.message.side': { after: 'staff' } },
    });
    await queueNotification(tx, deps, context, {
      messageId: replyId,
      applicationId: application.id,
      recipientPersonId: application.applicant_person_id,
    });
    await db
      .updateTable('grants.variation_request')
      .set({
        state: answer.outcome,
        reply_message_id: replyId,
        variation_id: variationId,
        decided_by: context.membership.id,
      })
      .where('id', '=', request.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.variation_ask_answered',
      entityId: application.id,
      changes: {
        'grants.variation_request.id': { after: request.id },
        'grants.variation_request.state': { before: 'waiting', after: answer.outcome },
        ...(variationId === null
          ? {}
          : { 'grants.variation_request.variation_id': { after: variationId } }),
      },
    });
    return readList(tx, context, application.id, application.status, { side: 'staff' });
  }

  async function listWaitingVariationRequests({
    tx,
  }: NoteArgs<unknown>): Promise<VariationRequestQueue> {
    const rows = await requestDb(tx)
      .selectFrom('grants.variation_request as v')
      .innerJoin('grants.application as a', 'a.id', 'v.application_id')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select([
        'v.id',
        'v.application_id',
        'v.kind',
        'v.requested_at',
        'p.title',
        'a.organisation_id',
      ])
      .where('v.state', '=', 'waiting')
      .orderBy('v.requested_at')
      .orderBy('v.id')
      .execute();
    const organisations = await organisationNames(
      tx,
      rows.flatMap((row) => row.organisation_id ?? []),
    );
    return {
      requests: rows.map((row) => {
        const name =
          row.organisation_id === null ? undefined : organisations.get(row.organisation_id);
        return {
          id: row.id,
          submissionId: row.application_id,
          grant: name === undefined ? row.title : `${name}, ${row.title}`,
          kind: row.kind as VariationRequestKind,
          requestedAt: new Date(row.requested_at).toISOString(),
        };
      }),
    };
  }

  return {
    listApplicantVariationRequests,
    askForVariation,
    withdrawVariationRequest,
    listVariationRequests,
    answerVariationRequest,
    listWaitingVariationRequests,
  };
}
