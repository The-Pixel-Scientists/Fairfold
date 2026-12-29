// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Writing a message in a conversation, for the message routes and for every
// other route that tells the other side something (ADR 0009, ADR 0033,
// ADR 0096). A funder's message writes one outbox row and queues one job for
// each person the conversation is with, in the request's transaction: a
// rolled back send leaves neither. A row holds ids and a status, never an
// address or any text, and the job holds the row's id and nothing else. The
// worker sends the email (job.ts). The applicant's messages queue none.

import type { NoteContext } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import type { MessageDependencies } from './context.ts';
import { peopleOn } from './conversations.ts';
import { messageDb } from './tables.ts';

type Sending = Pick<MessageDependencies, 'notes' | 'queueNotification'>;
type By = Pick<NoteContext, 'requestId' | 'membership' | 'audit'>;

export interface NewMessage {
  readonly applicationId: string;
  readonly conversationId: string;
  readonly side: 'applicant' | 'staff';
  readonly body: string;
  /** The member who wrote it on the staff side, the person on the applicant's. */
  readonly authorId: string;
  /** Whether the email carries its words, as it does unless a member keeps them out. */
  readonly wordsInEmail?: boolean;
}

/** Writes and records a message, queues its emails if it is the funder's, and answers its id. */
export async function sendMessage(
  tx: Tx,
  deps: Sending,
  context: By,
  message: NewMessage,
): Promise<string> {
  const { applicationId, conversationId, side } = message;
  const id = await deps.notes.addMessage(tx, {
    threadId: conversationId,
    side,
    body: message.body,
    authorId: message.authorId,
  });
  await context.audit.record({
    action: 'grants.application.message_sent',
    entityId: applicationId,
    changes: { 'app.message.id': { after: id }, 'app.message.side': { after: side } },
  });
  if (side === 'applicant') return id;

  const { audience_person_id: only } = await messageDb(tx)
    .selectFrom('grants.application_message')
    .select('audience_person_id')
    .where('thread_id', '=', conversationId)
    .executeTakeFirstOrThrow();
  const templateId = await anchorTemplate(tx, applicationId);
  for (const { personId } of await peopleOn(tx, applicationId)) {
    if (only !== null && only !== personId) continue;
    const row = await messageDb(tx)
      .insertInto('grants.message_notification')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        message_id: id,
        recipient_person_id: personId,
        template_version_id: templateId,
        carries_text: message.wordsInEmail ?? true,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await deps.queueNotification(tx, row.id, {
      requestId: context.requestId,
      membershipId: context.membership.id,
    });
  }
  return id;
}

/**
 * An outbox row points at a template version of the application's programme, and the first one
 * always exists. These emails are not made from a template, so the version only anchors the row.
 */
export async function anchorTemplate(tx: Tx, applicationId: string): Promise<string> {
  const { id } = await messageDb(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.email_template_version as t', 't.programme_id', 'r.programme_id')
    .select('t.id')
    .where('a.id', '=', applicationId)
    .orderBy('t.version')
    .orderBy('t.outcome')
    .limit(1)
    .executeTakeFirstOrThrow();
  return id;
}
