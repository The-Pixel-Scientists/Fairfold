// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Asks to change a grant (#242, migrations 0381 and 0492), matched with
// their contracts in apps/api/src/modules.ts. A grantee asks on a form in
// the portal: the ask and the funder's reply are messages in a conversation
// of their own (ADR 0096), so whatever else is said about it sits with them,
// and erasing the applicant clears them as it clears any conversation. Or
// they ask in a message, and a member writes down each thing it asks for
// (ADR 0097), linked to that message. Either way the row keeps the kind, the
// proposal, where the ask stands and the change it led to. Accepting one may
// make that change (make.ts), and the grantee gets a reply as a message,
// emailed as any other. Every change locks the application's row first.
// Audit events hold ids, kinds and states, never the words of an ask or a
// reply.

import { funderFormats } from '@pixel-scientists/db';
import {
  formatDay,
  formatMoney,
  todayIn,
  type Currency,
  type FormatCountry,
} from '@pixel-scientists/domain/platform';
import { organisationNames, personIdForUser } from '@pixel-scientists/party/server';

import {
  answerVariationRequestSchema,
  conversationMessages,
  labelInSentence,
  logChangesInputSchema,
  termsMessages,
  variationRequestInputSchema,
  variationRequestMessages,
  type AnswerVariationRequest,
  type BudgetMove,
  type ChangeOptions,
  type LogChangesInput,
  type LoggedChange,
  type VariationRequestKind,
  type VariationRequestList,
  type VariationRequestQueue,
} from '../../contracts/index.ts';
import type { AwardContext } from '../award/handlers.ts';
import { tellingSigners } from '../award/signers.ts';
import { currentAward, isClosed } from '../award/tables.ts';
import { standingOf } from '../colleagues/standing.ts';
import { applicationCurrency } from '../currency.ts';
import type { MessageDependencies } from '../messages/context.ts';
import { conversationsOn, peopleOn, startConversation } from '../messages/conversations.ts';
import { readByDealingWith } from '../messages/dealt-with.ts';
import { sendMessage } from '../messages/send.ts';
import type { NoteArgs } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import { refuseNoMoreTime } from '../terms/changes.ts';
import { grantDates } from '../terms/dates.ts';
import { changeKindHandlers, changeKinds } from './kinds.ts';
import { changeMaker, type ChangeDependencies, type Made } from './make.ts';
import { openReports, readAsks } from './read.ts';
import { requestDb } from './tables.ts';

const UNIQUE_VIOLATION = '23505';
const isDuplicate = (error: unknown) => (error as { code?: unknown }).code === UNIQUE_VIOLATION;

type Mine = { params: { applicationId: string } };
type MineOne = { params: { applicationId: string; requestId: string } };
type Submission = { params: { submissionId: string } };
type SubmissionOne = { params: { submissionId: string; requestId: string } };

/** The message that carries an ask: what it is about, then the grantee's own words. */
function askMessage(
  label: string,
  ask: {
    details: string;
    report: { title: string; dueOn: string } | null;
    proposedEndOn: string | null;
    proposedAwardMinor: number | null;
  },
  currency: Currency,
  country: FormatCountry,
) {
  const day = (date: string) => formatDay(date, undefined, country);
  const proposal =
    ask.report !== null
      ? `, for ${ask.report.title}, to ${day(ask.report.dueOn)}`
      : ask.proposedEndOn !== null
        ? `, to finish by ${day(ask.proposedEndOn)}`
        : ask.proposedAwardMinor !== null
          ? `, for an award of ${formatMoney({ amountMinor: ask.proposedAwardMinor, currency }, country)}`
          : '';
  return `Asked to change the grant: ${labelInSentence(label)}${proposal}.\n\n${ask.details}`;
}

function replyMessage(label: string, outcome: 'accepted' | 'declined', reply: string) {
  const kind = labelInSentence(label);
  const head =
    outcome === 'accepted'
      ? `We have agreed to your ask to change the grant (${kind}).`
      : `We cannot agree to your ask to change the grant (${kind}).`;
  return `${head}\n\n${reply}`;
}

type AnswerArgs<I> = NoteArgs<I> & { readonly context: AwardContext };

export function variationRequestHandlers(deps: MessageDependencies & ChangeDependencies) {
  const make = changeMaker(deps);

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
    const state = await grantState(tx, applicationId, status);
    const requests = await readAsks(tx, deps.notes, applicationId, viewer);
    if (requests.length > 0 && viewer.side === 'staff') {
      // The words are messages, so reading them is a read of the messages.
      await context.audit.read({
        action: 'grants.application.messages_viewed',
        entityId: applicationId,
      });
    }
    return {
      open: state.open,
      mayAsk: viewer.side === 'staff' ? true : viewer.mayAsk,
      award: state.award,
      kinds: (await changeKinds(tx)).used,
      reports: await openReports(tx, applicationId),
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

  /** The report a new date is asked for, if one is, which has not been sent yet. */
  async function openReport(
    tx: Tx,
    applicationId: string,
    reportId: string | null,
    dueOn: string | null,
  ): Promise<{ title: string; dueOn: string } | null> {
    if (reportId === null || dueOn === null) return null;
    const report = (await openReports(tx, applicationId)).find(({ id }) => id === reportId);
    if (report === undefined) throw deps.refuse(409, variationRequestMessages.reportNotOpen);
    if (report.dueOn === dueOn) throw deps.refuse(409, termsMessages.sameDueDate);
    return { title: report.title, dueOn };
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
    const { label, uses } = await changeKinds(tx);
    if (!uses(ask.kind)) throw deps.refuse(409, variationRequestMessages.kindNotTaken);
    const report = await openReport(tx, application.id, ask.reportId, ask.proposedDueOn);
    if (ask.proposedEndOn !== null) {
      await refuseNoMoreTime(deps, tx, application.id, ask.proposedEndOn);
    }
    if (ask.proposedAwardMinor !== null && ask.proposedAwardMinor === state.award?.amountMinor) {
      throw deps.refuse(400, variationRequestMessages.sameAmountAsked, [
        { field: 'proposedAwardMinor', message: variationRequestMessages.sameAmountAsked },
      ]);
    }
    const db = requestDb(tx);
    const waiting = await db
      .selectFrom('grants.variation_request')
      .select('id')
      .where('application_id', '=', application.id)
      .where('kind', '=', ask.kind)
      .where('state', '=', 'waiting')
      .where('logged', '=', false)
      .executeTakeFirst();
    if (waiting !== undefined) throw deps.refuse(409, variationRequestMessages.waiting);

    const conversationId = await startConversation(tx, deps.notes, {
      applicationId: application.id,
      subject: `Change to the grant: ${labelInSentence(label(ask.kind))}`,
    });
    const messageId = await sendMessage(tx, deps, context, {
      applicationId: application.id,
      conversationId,
      side: 'applicant',
      body: askMessage(
        label(ask.kind),
        { ...ask, report },
        state.currency,
        await funderFormats(tx),
      ),
      authorId: personId,
    });
    let id: string;
    try {
      ({ id } = await db
        .insertInto('grants.variation_request')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          application_id: application.id,
          kind: ask.kind,
          progress_report_id: ask.reportId,
          proposed_due_on: ask.proposedDueOn,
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
      .where('logged', '=', false)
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

  /** What a member chooses from as they write down what a message asks for. */
  async function getChangeOptions({ tx, input }: NoteArgs<Submission>): Promise<ChangeOptions> {
    const application = await requestDb(tx)
      .selectFrom('grants.application')
      .select(['id', 'status'])
      .where('id', '=', input.params.submissionId)
      .where('status', '<>', 'draft')
      .executeTakeFirst();
    if (application === undefined) throw deps.notFound();
    const state = await grantState(tx, application.id, application.status);
    const { lines } = await deps.schedule.readBudget(tx, application.id);
    return {
      open: state.open,
      kinds: (await changeKinds(tx)).used,
      currency: state.currency,
      awardMinor: state.award?.amountMinor ?? null,
      endsOn: (await grantDates(tx, application.id)).endsOn,
      reports: await openReports(tx, application.id),
      budgetLines: lines.map((line) => {
        const amountMinor = line.contractedMinor ?? line.plannedMinor;
        return {
          category: line.category,
          year: line.year,
          quarter: line.quarter,
          amountMinor,
          leftMinor: Math.max(amountMinor - (line.actualMinor ?? 0), 0),
        };
      }),
    };
  }

  /** Writes down each thing a grantee's message asks to change, for answering one by one. */
  async function logChanges(
    args: NoteArgs<
      { params: { submissionId: string; messageId: string } } & { body: LogChangesInput }
    >,
  ): Promise<VariationRequestList> {
    const { tx, context, input } = args;
    const { changes } = logChangesInputSchema.parse(input.body);
    const application = await lockApplication(tx, input.params.submissionId);
    const message = await requestDb(tx)
      .selectFrom('app.message as m')
      .innerJoin('grants.application_message as l', 'l.thread_id', 'm.thread_id')
      .select(['m.id', 'm.side'])
      .where('m.id', '=', input.params.messageId)
      .where('l.application_id', '=', application.id)
      .executeTakeFirst();
    if (message === undefined) throw deps.notFound();
    if (message.side !== 'applicant') {
      throw deps.refuse(409, variationRequestMessages.notFromThem);
    }
    const state = await grantState(tx, application.id, application.status);
    if (!state.open) throw deps.refuse(409, variationRequestMessages.notOpen);
    const { uses } = await changeKinds(tx);
    for (const change of changes) {
      if (!uses(change.kind)) throw deps.refuse(409, variationRequestMessages.kindOff);
      if (change.kind === 'report') {
        await openReport(tx, application.id, change.reportId, change.dueOn);
      }
      const { id } = await requestDb(tx)
        .insertInto('grants.variation_request')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          application_id: application.id,
          message_id: message.id,
          requested_by: context.membership.id,
          logged: true,
          ...proposalColumns(change),
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await context.audit.record({
        action: 'grants.application.change_logged',
        entityId: application.id,
        changes: {
          'grants.variation_request.id': { after: id },
          'grants.variation_request.kind': { after: change.kind },
          'grants.variation_request.message_id': { after: message.id },
        },
      });
    }
    return readList(tx, context, application.id, application.status, { side: 'staff' });
  }

  /** Takes back a change a member wrote down by mistake. The grantee was never told of it. */
  async function withdrawLoggedChange(
    args: NoteArgs<SubmissionOne>,
  ): Promise<VariationRequestList> {
    const { tx, context, input } = args;
    const application = await lockApplication(tx, input.params.submissionId);
    const withdrawn = await requestDb(tx)
      .updateTable('grants.variation_request')
      .set({ state: 'withdrawn' })
      .where('id', '=', input.params.requestId)
      .where('application_id', '=', application.id)
      .where('state', '=', 'waiting')
      .where('logged', '=', true)
      .returning('id')
      .executeTakeFirst();
    if (withdrawn === undefined) throw deps.refuse(409, variationRequestMessages.gone);
    await context.audit.record({
      action: 'grants.application.change_log_withdrawn',
      entityId: application.id,
      changes: {
        'grants.variation_request.id': { after: withdrawn.id },
        'grants.variation_request.state': { before: 'waiting', after: 'withdrawn' },
      },
    });
    return readList(tx, context, application.id, application.status, { side: 'staff' });
  }

  async function answerVariationRequest(
    args: AnswerArgs<SubmissionOne & { body: AnswerVariationRequest }>,
  ): Promise<VariationRequestList> {
    const { tx, context, input } = args;
    const answer = answerVariationRequestSchema.parse(input.body);
    const application = await lockApplication(tx, input.params.submissionId);
    const db = requestDb(tx);
    const request = await db
      .selectFrom('grants.variation_request as r')
      .innerJoin('app.message as m', 'm.id', 'r.message_id')
      .leftJoin('grants.message_email as e', (join) =>
        join.onRef('e.message_id', '=', 'm.id').on('e.held_for', '=', 'dropped'),
      )
      .select((eb) => [
        'r.id',
        'r.kind',
        'r.state',
        'r.logged',
        'e.received_at as emailed_at',
        'e.decided_at as email_added_at',
        'r.progress_report_id',
        eb.cast<string | null>('r.proposed_due_on', 'text').as('proposed_due_on'),
        eb.cast<string | null>('r.proposed_end_on', 'text').as('proposed_end_on'),
        'r.proposed_award_minor',
        'r.moves',
        'r.message_id',
        'm.thread_id',
        'm.created_at as asked_at',
      ])
      .where('r.id', '=', input.params.requestId)
      .where('r.application_id', '=', application.id)
      .executeTakeFirst();
    if (request?.state !== 'waiting') throw deps.refuse(409, variationRequestMessages.gone);
    // The form tells a grantee they will hear back, so an ask from it is never answered in silence.
    if (answer.reply === null && !request.logged) {
      throw deps.refuse(400, variationRequestMessages.reply, [
        { field: 'reply', message: variationRequestMessages.reply },
      ]);
    }
    const accepted = answer.outcome === 'accepted';
    const kind = request.kind as VariationRequestKind;
    const variationId = accepted ? answer.variationId : null;
    if (variationId !== null) {
      const variation = await db
        .selectFrom('grants.variation')
        .select('id')
        .where('id', '=', variationId)
        .where('application_id', '=', application.id)
        .executeTakeFirst();
      if (variation === undefined) throw deps.refuse(409, variationRequestMessages.variationGone);
    }
    const made: Made | { variation_id: string | null } =
      accepted && answer.make
        ? await tellingSigners(tx, deps, context, application.id, async () =>
            make(
              tx,
              context,
              application.id,
              {
                kind,
                reportId: request.progress_report_id,
                dueOn: request.proposed_due_on,
                endsOn: request.proposed_end_on,
                awardMinor:
                  request.proposed_award_minor === null
                    ? null
                    : Number(request.proposed_award_minor),
                moves: (request.moves ?? []) as unknown as BudgetMove[],
              },
              await reasonFrom(
                tx,
                new Date(request.asked_at),
                request.emailed_at,
                request.email_added_at,
              ),
            ),
          )
        : { variation_id: variationId };

    const replyId =
      answer.reply === null
        ? null
        : await reply(tx, context, application.id, request.thread_id, {
            body: request.logged
              ? answer.reply
              : replyMessage((await changeKinds(tx)).label(kind), answer.outcome, answer.reply),
          });
    // Answered here, the ask is not left on the list of messages waiting for somebody to open it.
    await readByDealingWith(tx, deps.notes, request.message_id);
    await db
      .updateTable('grants.variation_request')
      .set({
        state: answer.outcome,
        reply_message_id: replyId,
        decided_by: context.membership.id,
        ...made,
      })
      .where('id', '=', request.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.variation_ask_answered',
      entityId: application.id,
      changes: {
        'grants.variation_request.id': { after: request.id },
        'grants.variation_request.state': { before: 'waiting', after: answer.outcome },
        ...Object.fromEntries(
          Object.entries(made).flatMap(([column, value]: [string, unknown]) =>
            value === null ? [] : [[`grants.variation_request.${column}`, { after: value }]],
          ),
        ),
      },
    });
    return readList(tx, context, application.id, application.status, { side: 'staff' });
  }

  /** Answers in the conversation it was asked in, unless its one person no longer works on the grant. */
  async function reply(
    tx: Tx,
    context: AwardContext,
    applicationId: string,
    conversationId: string,
    message: { readonly body: string },
  ): Promise<string> {
    const [conversation] = await conversationsOn(tx, applicationId, { conversationId });
    const only = conversation?.audiencePersonId ?? null;
    if (only !== null) {
      const people = await peopleOn(tx, applicationId);
      if (!people.some(({ personId }) => personId === only)) {
        throw deps.refuse(409, conversationMessages.personGone);
      }
    }
    return sendMessage(tx, deps, context, {
      applicationId,
      conversationId,
      side: 'staff',
      body: message.body,
      authorId: context.membership.id,
    });
  }

  /**
   * Why a change was made, for the variation or the report's history. It names nobody. An email a
   * member added says when it was sent, which may be long before, and that nobody vouches for it.
   * One that gave no date of its own is kept with the time it was added as both.
   */
  async function reasonFrom(
    tx: Tx,
    askedAt: Date,
    emailedAt: Date | null,
    addedAt: Date | null,
  ): Promise<string> {
    const { timezone } = await requestDb(tx)
      .selectFrom('app.tenant')
      .select('timezone')
      .where('id', '=', (eb) => eb.fn<string>('app.current_tenant_id', []))
      .executeTakeFirstOrThrow();
    const day = formatDay(
      todayIn(timezone, emailedAt ?? askedAt),
      undefined,
      await funderFormats(tx),
    );
    if (emailedAt === null) return `The grantee asked for this in a message on ${day}.`;
    return emailedAt.getTime() === addedAt?.getTime()
      ? `The grantee asked for this in an email with no usable date, which a member of the team added on ${day}.`
      : `The grantee asked for this in an email dated ${day}, which a member of the team added.`;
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
    const { label } = await changeKinds(tx);
    return {
      requests: rows.map((row) => {
        const name =
          row.organisation_id === null ? undefined : organisations.get(row.organisation_id);
        return {
          id: row.id,
          submissionId: row.application_id,
          grant: name === undefined ? row.title : `${name}, ${row.title}`,
          kind: row.kind as VariationRequestKind,
          label: label(row.kind as VariationRequestKind),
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
    withdrawLoggedChange,
    listWaitingVariationRequests,
    getChangeOptions,
    logChanges,
    ...changeKindHandlers(),
  };
}

/** What a logged change proposes, as its row keeps it. */
function proposalColumns(change: LoggedChange) {
  switch (change.kind) {
    case 'report':
      return {
        kind: change.kind,
        progress_report_id: change.reportId,
        proposed_due_on: change.dueOn,
      };
    case 'time':
      return { kind: change.kind, proposed_end_on: change.endsOn };
    case 'budget':
      return {
        kind: change.kind,
        moves: change.moves.length === 0 ? null : JSON.stringify(change.moves),
        summary: change.summary,
      };
    case 'amount':
      return { kind: change.kind, proposed_award_minor: change.awardMinor };
    case 'other':
      return { kind: change.kind, summary: change.summary };
  }
}
