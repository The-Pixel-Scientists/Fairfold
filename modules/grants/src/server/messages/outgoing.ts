// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What every email a conversation sends has in common (ADR 0096), for the
// jobs that send them as app_worker: the address a reply goes to, which is
// each person's own in each conversation, and the record of an email
// Fairfold writes itself, such as a reminder, as a message in the
// conversation about the same thing.

import { storedBody } from '@pixel-scientists/domain/notes';

import type { DecisionEmailErrorCode } from '../../contracts/index.ts';
import type { MailSender } from '../decisions/context.ts';
import type { NotesPlatform } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import { conversationAbout, type Topic } from './conversations.ts';
import { marked } from './email.ts';
import { anchorTemplate } from './send.ts';
import { messageDb } from './tables.ts';

/** The failures worth another try: the mail server was not reached, or did not answer in time. */
export const TRANSIENT: ReadonlySet<DecisionEmailErrorCode> = new Set([
  'connection_failed',
  'timeout',
]);

export interface ConversationMail {
  readonly sender: MailSender;
  /** The applicant portal's origin, which the emails link to. */
  readonly portalOrigin: string;
  /** The address for a token, on a server that takes replies by email; otherwise there is none. */
  readonly replyAddress?: ((token: string) => string) | undefined;
}

export interface RecordedMail extends ConversationMail {
  readonly notes: Pick<NotesPlatform, 'addThread' | 'addMessage'>;
}

const TOKEN_LETTERS = 'abcdefghijklmnopqrstuvwxyz234567';

/** A new reply address token: 32 base32 letters, 160 random bits. */
export function newReplyToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => TOKEN_LETTERS[byte & 31]).join('');
}

/** The person's own reply address in the conversation, made with their first email; or none. */
export async function replyAddressOf(
  tx: Tx,
  deps: Pick<ConversationMail, 'replyAddress'>,
  conversationId: string,
  personId: string,
): Promise<string | undefined> {
  if (deps.replyAddress === undefined) return undefined;
  const db = messageDb(tx);
  const existing = await db
    .selectFrom('grants.message_address')
    .select('token')
    .where('thread_id', '=', conversationId)
    .where('person_id', '=', personId)
    .orderBy('created_at')
    .limit(1)
    .executeTakeFirst();
  if (existing !== undefined) return deps.replyAddress(existing.token);
  const token = newReplyToken();
  await db
    .insertInto('grants.message_address')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      thread_id: conversationId,
      person_id: personId,
      token,
    }))
    .execute();
  return deps.replyAddress(token);
}

/**
 * Sends an email Fairfold wrote and keeps it as a message in the conversation about the same
 * thing, sent or not. Answers what the sender did. After a failure worth another try nothing is
 * kept, and the caller must fail its job, so the conversation it may have started goes too.
 */
export async function sendRecorded(
  tx: Tx,
  deps: RecordedMail,
  email: {
    readonly applicationId: string;
    readonly topic: Topic;
    readonly personId: string;
    readonly to: string;
    readonly subject: string;
    readonly text: string;
    readonly requestId: string;
  },
): Promise<Awaited<ReturnType<MailSender['send']>>> {
  const conversationId = await conversationAbout(tx, deps.notes, email.applicationId, email.topic);
  const replyTo = await replyAddressOf(tx, deps, conversationId, email.personId);
  const result = await deps.sender.send({
    to: email.to,
    subject: email.subject,
    text: marked(email.text, replyTo !== undefined),
    requestId: email.requestId,
    conversation: {
      id: conversationId,
      automatic: true,
      ...(replyTo === undefined ? {} : { replyTo }),
    },
  });
  if (!result.sent && TRANSIENT.has(result.code)) return result;
  const stored = storedBody(email.text);
  if (stored === null) return result;
  const messageId = await deps.notes.addMessage(tx, {
    threadId: conversationId,
    side: 'staff',
    body: stored.body,
    authorId: null,
  });
  const templateId = await anchorTemplate(tx, email.applicationId);
  await messageDb(tx)
    .insertInto('grants.message_notification')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      message_id: messageId,
      recipient_person_id: email.personId,
      template_version_id: templateId,
      carries_text: true,
      ...(result.sent
        ? { status: 'sent', sent_at: eb.fn<Date>('now', []) }
        : { status: 'failed', error_code: result.code }),
    }))
    .execute();
  return result;
}
