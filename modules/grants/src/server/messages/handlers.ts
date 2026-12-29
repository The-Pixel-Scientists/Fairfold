// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Conversations between the people on an application and the funder
// (ADR 0004, ADR 0030, ADR 0096), matched with their contracts in
// apps/api/src/modules.ts. The side comes from the route and the author from
// the session, never from a request. Conversations open once the application
// is submitted. An application the caller does not work on answers 404, not
// 403, and so does a conversation with somebody else on one they do. Nothing
// here reads or changes a decision (rules 8 and 9). A funder's message queues
// its emails (send.ts); an applicant's queues none.

import { personAccounts, peopleByIds, personIdForUser } from '@pixel-scientists/party/server';

import {
  conversationMessages,
  decideHeldEmailInputSchema,
  sendMessageInputSchema,
  sendStaffMessageInputSchema,
  startApplicantConversationInputSchema,
  startStaffConversationInputSchema,
  type ApplicantConversationDetail,
  type ApplicantConversationList,
  type DecideHeldEmailInput,
  type SendMessageInput,
  type SendStaffMessageInput,
  type StaffConversationDetail,
  type StaffConversationList,
  type StartApplicantConversationInput,
  type StartStaffConversationInput,
  type WaitingConversationList,
  type WaitingConversationQuery,
} from '../../contracts/index.ts';
import { applicantNames, applicantParty } from '../applicants.ts';
import type { AttachmentContext } from '../attachments/context.ts';
import { currentAward } from '../award/tables.ts';
import { submittedApplication } from '../notes/application.ts';
import type { NoteArgs } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import type { ConversationDependencies } from './context.ts';
import {
  conversationsOn,
  peopleOn,
  startConversation,
  type Conversation,
} from './conversations.ts';
import { droppedEmailHandlers } from './dropped.ts';
import { sendMessage } from './send.ts';
import { messageDb } from './tables.ts';
import {
  applicantConversation,
  applicantConversations,
  isEmailedFile,
  staffConversation,
  staffConversations,
} from './views.ts';
import { waitingConversations } from './waiting.ts';

type Mine = { params: { applicationId: string } };
type MyConversation = { params: { applicationId: string; conversationId: string } };
type Submission = { params: { submissionId: string } };
type SubmissionConversation = { params: { submissionId: string; conversationId: string } };
type WithFile = { params: { fileId: string } };

type FileArgs<I> = NoteArgs<I> & { readonly context: Pick<AttachmentContext, 'files'> };

export function messageHandlers(deps: ConversationDependencies) {
  /** A submitted application the caller works on, and their person, or no record. */
  async function own(args: NoteArgs<Mine>, lock = false) {
    const { tx, context, input } = args;
    const personId = await personIdForUser(tx, context.session.userId);
    const application =
      personId === null
        ? undefined
        : await submittedApplication(tx, input.params.applicationId, {
            applicantPersonId: personId,
            lock,
          });
    if (application === undefined || personId === null) throw deps.notFound();
    return { applicationId: application.id, personId };
  }

  /** A conversation the caller is in, or no record. */
  async function mine(args: NoteArgs<MyConversation>, lock = false) {
    const { applicationId, personId } = await own(args, lock);
    const { conversationId } = args.input.params;
    const [conversation] = await conversationsOn(args.tx, applicationId, {
      personId,
      conversationId,
    });
    if (conversation === undefined) throw deps.notFound();
    return { applicationId, personId, conversation };
  }

  async function staffApplication(tx: Tx, submissionId: string, lock = false): Promise<string> {
    const application = await submittedApplication(tx, submissionId, { lock });
    if (application === undefined) throw deps.notFound();
    return application.id;
  }

  async function anyones(args: NoteArgs<SubmissionConversation>, lock = false) {
    const { submissionId, conversationId } = args.input.params;
    const applicationId = await staffApplication(args.tx, submissionId, lock);
    const conversation = await conversationIn(args.tx, applicationId, conversationId);
    return { applicationId, conversation };
  }

  async function conversationIn(
    tx: Tx,
    applicationId: string,
    conversationId: string,
  ): Promise<Conversation> {
    const [conversation] = await conversationsOn(tx, applicationId, { conversationId });
    if (conversation === undefined) throw deps.notFound();
    return conversation;
  }

  async function listApplicantConversations(
    args: NoteArgs<Mine>,
  ): Promise<ApplicantConversationList> {
    const { applicationId, personId } = await own(args);
    const conversations = await applicantConversations(
      args.tx,
      deps.notes,
      await conversationsOn(args.tx, applicationId, { personId }),
    );
    return { conversations, unreadCount: total(conversations, 'unreadCount') };
  }

  async function startApplicantConversation(
    args: NoteArgs<Mine & { body: StartApplicantConversationInput }>,
  ): Promise<ApplicantConversationDetail> {
    const { tx, context, input } = args;
    const { subject, body } = startApplicantConversationInputSchema.parse(input.body);
    const { applicationId, personId } = await own(args, true);
    const conversationId = await startConversation(tx, deps.notes, { applicationId, subject });
    await sendMessage(tx, deps, context, {
      applicationId,
      conversationId,
      side: 'applicant',
      body,
      authorId: personId,
    });
    return applicantConversation(
      tx,
      deps.notes,
      await conversationIn(tx, applicationId, conversationId),
      personId,
    );
  }

  async function getApplicantConversation(
    args: NoteArgs<MyConversation>,
  ): Promise<ApplicantConversationDetail> {
    const { conversation, personId } = await mine(args);
    return applicantConversation(args.tx, deps.notes, conversation, personId);
  }

  async function sendApplicantMessage(
    args: NoteArgs<MyConversation & { body: SendMessageInput }>,
  ): Promise<ApplicantConversationDetail> {
    const { tx, context, input } = args;
    const { applicationId, personId, conversation } = await mine(args, true);
    await sendMessage(tx, deps, context, {
      applicationId,
      conversationId: conversation.id,
      side: 'applicant',
      body: sendMessageInputSchema.parse(input.body).body,
      authorId: personId,
    });
    return applicantConversation(tx, deps.notes, conversation, personId);
  }

  async function markApplicantConversationRead(args: NoteArgs<MyConversation>): Promise<undefined> {
    const { conversation } = await mine(args);
    await deps.notes.markRead(args.tx, conversation.id, 'applicant');
  }

  async function downloadApplicantConversationFile(args: FileArgs<MyConversation & WithFile>) {
    const { conversation } = await mine(args);
    const { fileId } = args.input.params;
    if (!(await isEmailedFile(args.tx, conversation.id, fileId, { held: false }))) {
      throw deps.notFound();
    }
    return args.context.files.send(fileId, { audit: false });
  }

  async function applicantPartyOf(tx: Tx, applicationId: string): Promise<string> {
    const row = await messageDb(tx)
      .selectFrom('grants.application')
      .select(['organisation_id', 'applicant_person_id'])
      .where('id', '=', applicationId)
      .executeTakeFirstOrThrow();
    return applicantParty(row);
  }

  async function listStaffConversations({
    tx,
    input,
  }: NoteArgs<Submission>): Promise<StaffConversationList> {
    const applicationId = await staffApplication(tx, input.params.submissionId);
    const conversations = await staffConversations(
      tx,
      deps.notes,
      await conversationsOn(tx, applicationId),
    );
    const people = await peopleOn(tx, applicationId);
    const ids = people.map(({ personId }) => personId);
    const names = await peopleByIds(tx, ids);
    const accounts = await personAccounts(tx, ids);
    const party = await applicantPartyOf(tx, applicationId);
    return {
      applicant: (await applicantNames(tx, [party])).get(party) ?? '',
      awarded: (await currentAward(tx, applicationId)).awardMinor !== null,
      conversations,
      unreadCount: total(conversations, 'unreadCount'),
      heldCount: total(conversations, 'heldCount'),
      people: people.flatMap(({ personId, part }) =>
        names.get(personId)?.current === true
          ? [
              {
                personId,
                name: names.get(personId)?.name ?? null,
                part,
                hasEmail: (accounts.get(personId)?.email ?? null) !== null,
              },
            ]
          : [],
      ),
      repliesByEmail: deps.repliesByEmail,
    };
  }

  async function startStaffConversation(
    args: NoteArgs<Submission & { body: StartStaffConversationInput }>,
  ): Promise<StaffConversationDetail> {
    const { tx, context, input } = args;
    const message = startStaffConversationInputSchema.parse(input.body);
    const applicationId = await staffApplication(tx, input.params.submissionId, true);
    await requireStillThere(tx, applicationId, message.personId);
    const conversationId = await startConversation(tx, deps.notes, {
      applicationId,
      subject: message.subject,
      audiencePersonId: message.personId,
    });
    await sendMessage(tx, deps, context, {
      applicationId,
      conversationId,
      side: 'staff',
      body: message.body,
      authorId: context.membership.id,
      wordsInEmail: message.wordsInEmail,
    });
    return staffConversation(
      tx,
      deps.notes,
      applicationId,
      await conversationIn(tx, applicationId, conversationId),
    );
  }

  /** Nobody would read a message to one person who no longer works on the application. */
  async function requireStillThere(
    tx: Tx,
    applicationId: string,
    personId: string | null,
  ): Promise<void> {
    if (personId === null) return;
    const people = await peopleOn(tx, applicationId);
    if (!people.some((person) => person.personId === personId)) {
      throw deps.refuse(409, conversationMessages.personGone);
    }
  }

  async function getStaffConversation(
    args: NoteArgs<SubmissionConversation>,
  ): Promise<StaffConversationDetail> {
    const { applicationId, conversation } = await anyones(args);
    await args.context.audit.read({
      action: 'grants.application.messages_viewed',
      entityId: applicationId,
    });
    return staffConversation(args.tx, deps.notes, applicationId, conversation);
  }

  async function sendStaffMessage(
    args: NoteArgs<SubmissionConversation & { body: SendStaffMessageInput }>,
  ): Promise<StaffConversationDetail> {
    const { tx, context, input } = args;
    const { body, wordsInEmail } = sendStaffMessageInputSchema.parse(input.body);
    const { applicationId, conversation } = await anyones(args, true);
    await requireStillThere(tx, applicationId, conversation.audiencePersonId);
    await sendMessage(tx, deps, context, {
      applicationId,
      conversationId: conversation.id,
      side: 'staff',
      body,
      authorId: context.membership.id,
      wordsInEmail,
    });
    return staffConversation(tx, deps.notes, applicationId, conversation);
  }

  async function markStaffConversationRead(
    args: NoteArgs<SubmissionConversation>,
  ): Promise<undefined> {
    const { conversation } = await anyones(args);
    await deps.notes.markRead(args.tx, conversation.id, 'staff');
  }

  async function downloadStaffConversationFile(args: FileArgs<SubmissionConversation & WithFile>) {
    const { conversation } = await anyones(args);
    const { fileId } = args.input.params;
    if (!(await isEmailedFile(args.tx, conversation.id, fileId, { held: true }))) {
      throw deps.notFound();
    }
    return args.context.files.send(fileId, { audit: true });
  }

  /**
   * Adds a held email as a message from the person whose reply address it came to, for the member
   * who recognises it, or sets it aside: its words go now, and its files with the next sweep.
   */
  async function decideHeldEmail(
    args: NoteArgs<
      { params: SubmissionConversation['params'] & { emailId: string } } & {
        body: DecideHeldEmailInput;
      }
    >,
  ): Promise<StaffConversationDetail> {
    const { tx, context, input } = args;
    const { decision } = decideHeldEmailInputSchema.parse(input.body);
    const { applicationId, conversation } = await anyones(args, true);
    const db = messageDb(tx);
    const email = await db
      .selectFrom('grants.message_email')
      .select(['id', 'person_id', 'body', 'state'])
      .where('id', '=', input.params.emailId)
      .where('thread_id', '=', conversation.id)
      .forUpdate()
      .executeTakeFirst();
    if (email === undefined) throw deps.notFound();
    if (email.state !== 'waiting' || email.body === null) {
      throw deps.refuse(409, conversationMessages.decided);
    }

    let messageId: string | null = null;
    if (decision === 'add') {
      const person = (await peopleByIds(tx, [email.person_id])).get(email.person_id);
      if (person?.current !== true) throw deps.refuse(409, conversationMessages.cannotAdd);
      messageId = await deps.notes.addMessage(tx, {
        threadId: conversation.id,
        side: 'applicant',
        body: email.body,
        authorId: email.person_id,
      });
    } else {
      await db.deleteFrom('grants.message_email_file').where('email_id', '=', email.id).execute();
    }
    const state = decision === 'add' ? 'added' : 'discarded';
    await db
      .updateTable('grants.message_email')
      .set({ state, message_id: messageId, body: null, decided_by: context.membership.id })
      .where('id', '=', email.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.held_email_decided',
      entityId: applicationId,
      changes: {
        'grants.message_email.id': { after: email.id },
        'grants.message_email.state': { before: 'waiting', after: state },
        ...(messageId === null ? {} : { 'app.message.id': { after: messageId } }),
      },
    });
    return staffConversation(tx, deps.notes, applicationId, conversation);
  }

  function listWaitingConversations({
    tx,
    context,
    input,
  }: NoteArgs<{ query: WaitingConversationQuery }>): Promise<WaitingConversationList> {
    return waitingConversations(tx, input.query, context.membership.id);
  }

  return {
    listApplicantConversations,
    startApplicantConversation,
    getApplicantConversation,
    sendApplicantMessage,
    markApplicantConversationRead,
    downloadApplicantConversationFile,
    listStaffConversations,
    startStaffConversation,
    getStaffConversation,
    sendStaffMessage,
    markStaffConversationRead,
    downloadStaffConversationFile,
    decideHeldEmail,
    ...droppedEmailHandlers(deps),
    listWaitingConversations,
  };
}

const total = <K extends string>(rows: readonly Record<K, number>[], key: K): number =>
  rows.reduce((sum, row) => sum + row[key], 0);
