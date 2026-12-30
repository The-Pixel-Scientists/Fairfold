// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An email a member drops onto a conversation (ADR 0110). It becomes a
// message from the person on the application the member says wrote it, as a
// held email does when staff add it (ADR 0096), with what came attached. The
// record says it was dropped, by whom and from which address, so nothing
// here passes for an email the relay vouched for. One the team sent is
// refused: it is nobody's on the application.

import { MAX_MESSAGE_SUBJECT_LENGTH, unreadCount } from '@pixel-scientists/domain/notes';
import { personAccounts, peopleByIds } from '@pixel-scientists/party/server';

import {
  conversationMessages,
  type AddEmailQuery,
  type ConversationEmail,
  type StaffConversationDetail,
  type StartFromEmailQuery,
} from '../../contracts/index.ts';
import type { AttachmentContext } from '../attachments/context.ts';
import { submittedApplication } from '../notes/application.ts';
import type { NoteContext, NoteDependencies } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import {
  conversationsOn,
  peopleOn,
  startConversation,
  type Conversation,
} from './conversations.ts';
import { messageDb } from './tables.ts';
import { staffConversation } from './views.ts';

/** An email read from a file, as a conversation keeps one. */
export interface DroppedMessage {
  readonly headerMessageId: string | null;
  readonly subject: string;
  readonly sentAt: Date | null;
  readonly fromName: string | null;
  readonly fromAddress: string;
  readonly fromTeam: boolean;
  /** What its writer wrote, without the earlier emails under it. */
  readonly body: string;
  /** Everything it says, where that is more. */
  readonly whole: string | null;
  readonly files: readonly { readonly name: string; readonly bytes: number }[];
  /** The people in the records it is from, to or copied to, or whose emails it quotes. */
  readonly people: readonly { readonly id: string; readonly address: string }[];
  /** Checks and stores what came attached, in the request's transaction. */
  store(): Promise<
    readonly {
      readonly position: number;
      readonly name: string;
      readonly file_id: string | null;
      readonly refusal: string | null;
    }[]
  >;
}

export type DropContext = NoteContext & Pick<AttachmentContext, 'files'>;

export interface DroppedEmailDependencies extends NoteDependencies {
  /** Reads the file, or throws a refusal that says what to do. */
  readonly readDroppedEmail: (
    tx: Tx,
    context: DropContext,
    bytes: Uint8Array,
  ) => Promise<DroppedMessage>;
}

export interface Drop<I> {
  readonly tx: Tx;
  readonly context: DropContext;
  readonly input: I & { readonly body: { readonly bytes: Uint8Array } };
}

type Submission = { readonly params: { readonly submissionId: string } };
type InConversation = {
  readonly params: { readonly submissionId: string; readonly conversationId: string };
};

/** When the email says it was sent, or null where it does not say or says a time still to come. */
const usableDate = ({ sentAt }: DroppedMessage, now: Date): Date | null =>
  sentAt === null || sentAt > now ? null : sentAt;

export function droppedEmailHandlers(deps: DroppedEmailDependencies) {
  /** Locked when it is written to, so two members dropping one email do not add it twice. */
  async function application(tx: Tx, submissionId: string, lock = false): Promise<string> {
    const found = await submittedApplication(tx, submissionId, { lock });
    if (found === undefined) throw deps.notFound();
    return found.id;
  }

  /** Whoever works on the application now and has this address: the applicant before a colleague. */
  async function writerOf(
    tx: Tx,
    applicationId: string,
    email: DroppedMessage,
  ): Promise<string | null> {
    const ids = (await peopleOn(tx, applicationId)).map(({ personId }) => personId);
    const accounts = await personAccounts(tx, ids);
    return ids.find((id) => accounts.get(id)?.email?.toLowerCase() === email.fromAddress) ?? null;
  }

  /**
   * The conversation on the application that has the email already: by its Message-ID or, for one
   * with none, as an email pasted in has, by who sent it, when, and what it says.
   */
  async function alreadyIn(
    tx: Tx,
    applicationId: string,
    email: DroppedMessage,
    conversationId?: string,
  ): Promise<string | null> {
    const { headerMessageId, body, whole } = email;
    const sentAt = usableDate(email, new Date());
    let query = messageDb(tx)
      .selectFrom('grants.message_email as e')
      .innerJoin('grants.application_message as l', 'l.thread_id', 'e.thread_id')
      .select('e.thread_id')
      .where('l.application_id', '=', applicationId)
      .where((eb) =>
        headerMessageId === null
          ? eb.and([
              eb('e.header_message_id', 'is', null),
              eb('e.held_for', '=', 'dropped'),
              eb('e.from_address', '=', email.fromAddress),
              eb('e.received_at', '=', sentAt ?? eb.ref('e.decided_at')),
              eb.exists(
                eb
                  .selectFrom('app.message as m')
                  .select('m.id')
                  .whereRef('m.id', '=', 'e.message_id')
                  .where('m.body', 'in', whole === null ? [body] : [body, whole]),
              ),
            ])
          : eb('e.header_message_id', '=', headerMessageId),
      );
    if (conversationId !== undefined) query = query.where('e.thread_id', '=', conversationId);
    return (await query.limit(1).executeTakeFirst())?.thread_id ?? null;
  }

  async function readConversationEmail({
    tx,
    context,
    input,
  }: Drop<Submission>): Promise<ConversationEmail> {
    const applicationId = await application(tx, input.params.submissionId);
    const email = await deps.readDroppedEmail(tx, context, input.body.bytes);
    return {
      subject: email.subject,
      sentAt: email.sentAt?.toISOString() ?? null,
      fromName: email.fromName,
      fromAddress: email.fromAddress,
      fromTeam: email.fromTeam,
      body: email.body,
      whole: email.whole,
      files: email.files.map(({ name, bytes }) => ({ name, bytes })),
      personId: await writerOf(tx, applicationId, email),
      alreadyIn: await alreadyIn(tx, applicationId, email),
    };
  }

  /** The email, and its writer, who must work on the application and be somebody else than the team. */
  async function checked(
    { tx, context, input }: Drop<object>,
    applicationId: string,
    personId: string,
  ): Promise<DroppedMessage> {
    const email = await deps.readDroppedEmail(tx, context, input.body.bytes);
    if (email.fromTeam && (await writerOf(tx, applicationId, email)) === null) {
      throw deps.refuse(409, conversationMessages.fromTeam);
    }
    const people = await peopleOn(tx, applicationId);
    const person = (await peopleByIds(tx, [personId])).get(personId);
    if (!people.some((one) => one.personId === personId) || person?.current !== true) {
      throw deps.refuse(409, conversationMessages.personGone);
    }
    return email;
  }

  async function add(
    { tx, context }: Drop<object>,
    applicationId: string,
    conversationId: string,
    { personId, words }: AddEmailQuery,
    email: DroppedMessage,
  ): Promise<void> {
    const body = words === 'all' ? (email.whole ?? email.body) : email.body;
    const messageId = await deps.notes.addMessage(tx, {
      threadId: conversationId,
      side: 'applicant',
      body,
      authorId: personId,
    });
    const now = new Date();
    const { id: emailId } = await messageDb(tx)
      .insertInto('grants.message_email')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        thread_id: conversationId,
        person_id: personId,
        message_id: messageId,
        header_message_id: email.headerMessageId,
        from_name: email.fromName,
        from_address: email.fromAddress,
        state: 'added',
        held_for: 'dropped',
        // With no date to go by, both are the time it was added, which is how it is told apart.
        received_at: usableDate(email, now) ?? now,
        decided_by: context.membership.id,
        decided_at: now,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    // Whoever else what is kept is about, so erasure and subject access find it for them too.
    const others = email.people.filter(
      ({ id, address }) =>
        id !== personId && (address === email.fromAddress || body.toLowerCase().includes(address)),
    );
    if (others.length > 0) {
      await messageDb(tx)
        .insertInto('grants.message_email_party')
        .values((eb) =>
          others.map(({ id }) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            email_id: emailId,
            person_id: id,
          })),
        )
        .execute();
    }
    const files = await email.store();
    if (files.length > 0) {
      await messageDb(tx)
        .insertInto('grants.message_email_file')
        .values((eb) =>
          files.map((file) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            email_id: emailId,
            ...file,
          })),
        )
        .execute();
    }
    await context.audit.record({
      action: 'grants.application.email_added',
      entityId: applicationId,
      changes: {
        'grants.message_email.id': { after: emailId },
        'grants.message_email.held_for': { after: 'dropped' },
        'app.message.id': { after: messageId },
        'grants.message_email_party.person_id': { after: others.map(({ id }) => id) },
      },
    });
  }

  async function shown(
    tx: Tx,
    applicationId: string,
    conversation: Conversation | undefined,
  ): Promise<StaffConversationDetail> {
    if (conversation === undefined) throw deps.notFound();
    return staffConversation(tx, deps.notes, applicationId, conversation);
  }

  async function addConversationEmail(
    args: Drop<InConversation & { readonly query: AddEmailQuery }>,
  ): Promise<StaffConversationDetail> {
    const { tx, input } = args;
    const { submissionId, conversationId } = input.params;
    const { personId } = input.query;
    const applicationId = await application(tx, submissionId, true);
    const [conversation] = await conversationsOn(tx, applicationId, { conversationId });
    if (conversation === undefined) throw deps.notFound();
    const { audiencePersonId: only } = conversation;
    if (only !== null && only !== personId) throw deps.refuse(409, conversationMessages.notInIt);
    const email = await checked(args, applicationId, personId);
    if ((await alreadyIn(tx, applicationId, email, conversationId)) !== null) {
      throw deps.refuse(409, conversationMessages.alreadyHere);
    }
    const before = (await deps.notes.readThreads(tx, [conversationId])).get(conversationId);
    await add(args, applicationId, conversationId, input.query, email);
    // Whoever added it has read it. Anything that was waiting before still is.
    if (before !== undefined && unreadCount(before, 'staff') === 0) {
      await deps.notes.markRead(tx, conversationId, 'staff');
    }
    return shown(tx, applicationId, conversation);
  }

  async function startConversationFromEmail(
    args: Drop<Submission & { readonly query: StartFromEmailQuery }>,
  ): Promise<StaffConversationDetail> {
    const { tx, input } = args;
    const { personId, with: audience } = input.query;
    const applicationId = await application(tx, input.params.submissionId, true);
    const email = await checked(args, applicationId, personId);
    if ((await alreadyIn(tx, applicationId, email)) !== null) {
      throw deps.refuse(409, conversationMessages.alreadyElsewhere);
    }
    const conversationId = await startConversation(tx, deps.notes, {
      applicationId,
      subject:
        Array.from(email.subject).slice(0, MAX_MESSAGE_SUBJECT_LENGTH).join('').trim() ||
        'An email with no subject',
      audiencePersonId: audience === 'person' ? personId : null,
    });
    await add(args, applicationId, conversationId, input.query, email);
    // Whoever dropped it has read it, and it is all there is to read.
    await deps.notes.markRead(tx, conversationId, 'staff');
    const [conversation] = await conversationsOn(tx, applicationId, { conversationId });
    return shown(tx, applicationId, conversation);
  }

  return { readConversationEmail, addConversationEmail, startConversationFromEmail };
}
