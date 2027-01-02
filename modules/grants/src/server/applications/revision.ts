// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sending a submitted application back to its applicant for changes (issue
// 181, migration 0300), matched with its contracts in apps/api/src/modules.ts.
// Staff send it back with a reason, which starts a conversation with everyone
// on the application and is emailed to them (ADR 0033, ADR 0096). The application stays submitted and in its stage; while
// the request is open its answers and files change as a draft's do (kept.ts
// keeps what they said before, and the ids of the questions that changed). The applicant sends their
// changes, checked as a submission is, or staff take the request back, which
// puts back what was last sent. Every change locks the application's row first. The audit records the request's
// id and the changed field ids, never the reason or an answer.

import { projectedAnswersSchemas } from '@pixel-scientists/domain/api';
import {
  checkEligibility,
  projectAnswers,
  questionsOf,
  validateAnswers,
  type Answers,
} from '@pixel-scientists/domain/forms';
import { messages } from '@pixel-scientists/domain/platform';

import type {
  Application,
  Revision,
  RevisionList,
  RevisionRequest,
  SubmitApplicationInput,
} from '../../contracts/index.ts';
import { revisionMessages, revisionRequestSchema } from '../../contracts/index.ts';
import { definitionOf } from '../forms/read.ts';
import type { MessageDependencies } from '../messages/context.ts';
import { conversationOf, startConversation } from '../messages/conversations.ts';
import { sendMessage } from '../messages/send.ts';
import type { NoteArgs } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import { fullName, peopleByMembership } from '../submissions/read.ts';
import type { ApplicationArgs, ApplicationDependencies, ApplicationParams } from './context.ts';
import { requireMaySubmit } from '../colleagues/standing.ts';
import { readAttachments } from '../attachments/read.ts';
import { recordCheck } from './draft.ts';
import { changedFieldIds, keptAnswers, putBackSubmitted, unsentAnswers } from './kept.ts';
import { lockOwn, refusals } from './lock.ts';
import { answersWithFiles, ownApplication } from './read.ts';
import { applicationsDb } from './tables.ts';

type Submission = { params: { submissionId: string } };
type SubmissionRevision = { params: { submissionId: string; revisionId: string } };

/** What the applicant reads first, before the funder's own reason. */
const SENT_BACK =
  'We have sent your application back for you to change and send again. Your answers are open to you until you send your changes.';
const TAKEN_BACK = 'We no longer need changes to your application. It is with us again,';
/** How the message ends: by whether they had made changes, and whether what was sent was kept. */
const TAKEN_BACK_WITH = {
  nothing: 'as you last sent it.',
  unsent:
    'as you last sent it. You had changed it and not sent your changes, so they are not part of it. We have kept them beside it. You can read them when you open your application, and we can read them too.',
  unkept: 'with the answers it has now.',
} as const;

export function revisionHandlers(deps: MessageDependencies & ApplicationDependencies) {
  /** The submitted or withdrawn application, staff side, locked when asked; drafts are not there. */
  async function staffApplication(tx: Tx, id: string, lock = false) {
    const db = applicationsDb(tx);
    const query = db
      .selectFrom('grants.application')
      .select(['id', 'status', 'answers', 'answers_version', 'form_version_id'])
      .where('id', '=', id)
      .where('status', '<>', 'draft');
    const row = await (lock ? query.forNoKeyUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const form = await db
      .selectFrom('grants.form_version')
      .select('definition')
      .where('id', '=', row.form_version_id)
      .executeTakeFirstOrThrow();
    return { ...row, definition: form.definition };
  }

  async function readList(
    tx: Tx,
    context: NoteArgs<unknown>['context'],
    {
      id: applicationId,
      answers,
      definition,
    }: { id: string; answers: unknown; definition: unknown },
  ): Promise<RevisionList> {
    const rows = await applicationsDb(tx)
      .selectFrom('grants.application_revision')
      .selectAll()
      .where('application_id', '=', applicationId)
      .orderBy('requested_at', 'desc')
      .orderBy('id')
      .execute();
    if (rows.length === 0) return { open: null, revisions: [] };
    // The reason is a message, so reading it is a read of the messages.
    await context.audit.read({
      action: 'grants.application.messages_viewed',
      entityId: applicationId,
    });
    const bodies = await deps.notes.readBodies(
      tx,
      rows.map((row) => row.message_id),
    );
    const people = await peopleByMembership(tx, [
      ...rows.map((row) => row.requested_by),
      ...rows.flatMap((row) => (row.closed_by === null ? [] : [row.closed_by])),
    ]);
    const form = definitionOf(definition);
    const labels = new Map(
      form === null ? [] : questionsOf(form).map((field) => [field.id, field.label] as const),
    );
    const unsent = await unsentAnswers(tx, applicationId);
    const said = await saidBefore(tx, applicationId, answers, form, rows, unsent);
    const member = (id: string) => ({ membershipId: id, name: fullName(people.get(id)) });
    const revisions: Revision[] = rows.map((row) => ({
      id: row.id,
      requestedAt: row.requested_at.toISOString(),
      requestedBy: member(row.requested_by),
      message: bodies.get(row.message_id) ?? '',
      answersVersionBefore: row.answers_version_before,
      changedFields: row.changed_fields.map((id) => ({ id, label: labels.get(id) ?? null })),
      closing: row.closing,
      closedAt: row.closed_at?.toISOString() ?? null,
      closedBy: row.closed_by === null ? null : member(row.closed_by),
      answersVersionAfter: row.answers_version_after,
      ...(said.has(row.id) ? { answers: said.get(row.id) } : {}),
      ...(unsent.has(row.id) ? { unsent: true } : {}),
    }));
    return { open: revisions.find((revision) => revision.closing === null) ?? null, revisions };
  }

  /**
   * What each closed request's questions said before the change and after it, as staff may see
   * them. After one request comes the version the next one kept, and after the last what the
   * application says now. After one taken back come the changes never sent. One made before migration 0610 kept nothing, and has none.
   */
  async function saidBefore(
    tx: Tx,
    applicationId: string,
    saved: unknown,
    form: ReturnType<typeof definitionOf>,
    rows: readonly { id: string; closing: string | null; changed_fields: string[] }[],
    unsent: ReadonlyMap<string, Answers>,
  ): Promise<ReadonlyMap<string, Revision['answers']>> {
    const kept = await keptAnswers(tx, applicationId);
    const said = new Map<string, Revision['answers']>();
    if (form === null || kept.size === 0) return said;
    const files = await readAttachments(tx, applicationId, true);
    let after = await answersWithFiles(tx, applicationId, saved);
    // Latest first, so each request's `after` is what the one after it started from.
    for (const row of rows) {
      const before = kept.get(row.id);
      if (before !== undefined && row.closing !== null) {
        const changed = new Set(row.changed_fields);
        const only = (answers: Answers) =>
          Object.fromEntries(
            Object.entries(projectAnswers(form, answers, 'staff')).filter(([id]) =>
              changed.has(id),
            ),
          );
        const [was, now] = [only(before), only(unsent.get(row.id) ?? after)];
        const named = new Set([was, now].flatMap((answers) => Object.values(answers).flat()));
        said.set(row.id, {
          before: projectedAnswersSchemas.staff.parse(was),
          after: projectedAnswersSchemas.staff.parse(now),
          files: files.filter((file) => named.has(file.id)),
        });
      }
      after = before ?? after;
    }
    return said;
  }

  /** The questions a request changed, leaving out any put back as they were before it. */
  async function changedBy(tx: Tx, applicationId: string, saved: unknown, id: string) {
    const before = (await keptAnswers(tx, applicationId)).get(id);
    if (before === undefined) return undefined;
    return changedFieldIds(before, await answersWithFiles(tx, applicationId, saved)).slice(0, 500);
  }

  async function listRevisions(args: NoteArgs<Submission>): Promise<RevisionList> {
    const { tx, context, input } = args;
    const application = await staffApplication(tx, input.params.submissionId);
    return readList(tx, context, application);
  }

  async function requestRevision(
    args: NoteArgs<Submission & { body: RevisionRequest }>,
  ): Promise<RevisionList> {
    const { tx, context, input } = args;
    const application = await staffApplication(tx, input.params.submissionId, true);
    if (application.status !== 'submitted') {
      throw deps.refuse(409, revisionMessages.notSubmitted);
    }
    const db = applicationsDb(tx);
    const released = await db
      .selectFrom('grants.decision')
      .select('application_id')
      .where('application_id', '=', application.id)
      .where('released_at', 'is not', null)
      .executeTakeFirst();
    if (released !== undefined) throw deps.refuse(409, revisionMessages.decided);
    const open = await db
      .selectFrom('grants.application_revision')
      .select('id')
      .where('application_id', '=', application.id)
      .where('closing', 'is', null)
      .executeTakeFirst();
    if (open !== undefined) throw deps.refuse(409, revisionMessages.alreadyOpen);

    const { reason } = revisionRequestSchema.parse(input.body);
    const conversationId = await startConversation(tx, deps.notes, {
      applicationId: application.id,
      subject: 'Changes to your application',
    });
    const messageId = await sendMessage(tx, deps, context, {
      applicationId: application.id,
      conversationId,
      side: 'staff',
      body: `${SENT_BACK}\n\n${reason}`,
      authorId: context.membership.id,
    });
    const revision = await db
      .insertInto('grants.application_revision')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: application.id,
        message_id: messageId,
        answers_version_before: application.answers_version,
        requested_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.application.sent_back',
      entityId: application.id,
      changes: { 'grants.application_revision.id': { after: revision.id } },
    });
    return readList(tx, context, application);
  }

  async function cancelRevision(args: NoteArgs<SubmissionRevision>): Promise<RevisionList> {
    const { tx, context, input } = args;
    const application = await staffApplication(tx, input.params.submissionId, true);
    // Withdrawn, it is with nobody, and never changes again.
    if (application.status !== 'submitted') throw deps.refuse(409, revisionMessages.notOpen);
    const db = applicationsDb(tx);
    const open = await db
      .selectFrom('grants.application_revision')
      .select(['id', 'message_id', 'requested_at', 'answers_version_before'])
      .where('id', '=', input.params.revisionId)
      .where('application_id', '=', application.id)
      .where('closing', 'is', null)
      .executeTakeFirst();
    if (open === undefined) throw deps.refuse(409, revisionMessages.notOpen);
    const sent = (await keptAnswers(tx, application.id)).get(open.id);
    const typed = await answersWithFiles(tx, application.id, application.answers);
    const changed = sent === undefined ? undefined : changedFieldIds(sent, typed).slice(0, 500);
    const unsent = sent !== undefined && changed !== undefined && changed.length > 0;
    const version = unsent
      ? await putBackSubmitted(tx, application, open.id, {
          sent,
          unsent: typed,
          by: context.membership.id,
        })
      : application.answers_version;
    if (unsent) await checkAgain(tx, context, application, sent, open.requested_at);
    await db
      .updateTable('grants.application_revision')
      .set({
        ...(changed === undefined ? {} : { changed_fields: changed }),
        closing: 'cancelled',
        closed_by: context.membership.id,
        answers_version_after: version,
      })
      .where('id', '=', open.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.changes_request_withdrawn',
      entityId: application.id,
      changes: {
        'grants.application_revision.id': { after: open.id },
        'grants.application_revision.closing': { before: null, after: 'cancelled' },
      },
    });
    const ending = unsent
      ? 'unsent'
      : // A request made before migration 0610 kept nothing to put back.
        sent === undefined && open.answers_version_before !== application.answers_version
        ? 'unkept'
        : 'nothing';
    await sendMessage(tx, deps, context, {
      applicationId: application.id,
      conversationId: await conversationOf(tx, open.message_id),
      side: 'staff',
      body: `${TAKEN_BACK} ${TAKEN_BACK_WITH[ending]}`,
      authorId: context.membership.id,
    });
    return readList(tx, context, await staffApplication(tx, application.id));
  }

  /** Records where the answers put back stand, if the changes never sent were checked meanwhile. */
  async function checkAgain(
    tx: Tx,
    context: NoteArgs<unknown>['context'],
    application: { id: string; form_version_id: string; definition: unknown },
    sent: Answers,
    since: Date,
  ): Promise<void> {
    const form = definitionOf(application.definition);
    const checked = await applicationsDb(tx)
      .selectFrom('grants.eligibility_result')
      .select('id')
      .where('application_id', '=', application.id)
      .where('checked_at', '>=', since)
      .limit(1)
      .executeTakeFirst();
    if (form === null || checked === undefined) return;
    const result = checkEligibility(form, sent);
    if (result.status === 'incomplete') return;
    await recordCheck(
      tx,
      context,
      { id: application.id, formVersionId: application.form_version_id },
      result,
    );
  }

  /**
   * Sends the changes: the saved answers are checked as a submission's are, the request closes
   * and the application stays where it was, its submission time and lateness as they were.
   */
  async function resubmitApplication({
    tx,
    context,
    input,
  }: ApplicationArgs<ApplicationParams & { body: SubmitApplicationInput }>): Promise<Application> {
    const { userId } = context.session;
    const { applicationId } = input.params;
    const application = await lockOwn(tx, deps, userId, applicationId);
    await requireMaySubmit(tx, deps, applicationId, userId);
    if (!application.inRevision) throw deps.refuse(409, revisionMessages.applicantNotOpen);
    if (application.answersVersion !== input.body.basedOn) {
      throw deps.refuse(409, refusals.stale);
    }
    const { definition } = application;
    const answers = await answersWithFiles(tx, applicationId, application.answers);
    const problems = validateAnswers(definition, answers, 'submit');
    if (problems.length > 0) throw deps.refuse(400, messages.fixFields, problems);
    const eligibility = checkEligibility(definition, answers);
    if (eligibility.status === 'stopped') {
      const { fieldId, explanation } = eligibility;
      throw deps.refuse(400, explanation, [{ field: fieldId, message: explanation }]);
    }
    if (eligibility.status === 'incomplete') throw deps.refuse(400, refusals.notEligible);

    const open = await applicationsDb(tx)
      .selectFrom('grants.application_revision')
      .select('id')
      .where('application_id', '=', applicationId)
      .where('closing', 'is', null)
      .executeTakeFirstOrThrow();
    const changed = await changedBy(tx, applicationId, application.answers, open.id);
    const closed = await applicationsDb(tx)
      .updateTable('grants.application_revision')
      .set({
        ...(changed === undefined ? {} : { changed_fields: changed }),
        closing: 'resubmitted',
        closed_by: context.membership.id,
        answers_version_after: application.answersVersion,
      })
      .where('id', '=', open.id)
      .returning(['id', 'changed_fields'])
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.application.resubmitted',
      entityId: applicationId,
      changes: {
        'grants.application_revision.id': { after: closed.id },
        'grants.application_revision.closing': { before: null, after: 'resubmitted' },
        'grants.application_revision.changed_fields': { after: closed.changed_fields },
      },
    });
    return ownApplication(tx, deps, userId, applicationId);
  }

  return { listRevisions, requestRevision, cancelRevision, resubmitApplication };
}
