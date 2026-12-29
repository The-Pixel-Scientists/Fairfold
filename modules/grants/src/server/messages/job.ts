// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emailing one message to one person, for the worker's job (ADR 0009,
// ADR 0033, ADR 0096). The job holds an outbox row's id, and everything else
// is read here, in the job's own tenant transaction as app_worker. This
// locks the row, leaves a row that is no longer queued alone, checks the
// message and its application still exist and the person still works on it,
// reads their address through party's contact details, sends the email
// (email.ts) and marks the row sent or failed with a code, never a message.
// The message's words are read only for a row that carries them. A
// connection that fails or times out is left for the job to try again, and
// the row stays queued. Delivery is at least once: a crash between the mail
// server accepting the email and the commit sends it again on the retry.
// Nothing here changes an application or a decision (rule 9).

import { contactDetails } from '@pixel-scientists/party/server';

import type { DecisionEmailErrorCode } from '../../contracts/index.ts';
import { portalBase } from '../portal-link.ts';
import type { Tx } from '../programme/tables.ts';
import { peopleOn } from './conversations.ts';
import { messageEmail } from './email.ts';
import { replyAddressOf, TRANSIENT, type ConversationMail } from './outgoing.ts';
import { messageDb } from './tables.ts';

export type MessageNotificationDependencies = ConversationMail;

export interface MessageNotificationJob {
  readonly notificationId: string;
  readonly requestId: string;
}

/**
 * `sent` or `failed`: the row was marked. `skipped`: grants is off, or the row was already
 * handled. `retry`: the mail server could not be reached. `missing`: no such row in this tenant,
 * or its message or application is gone.
 */
export type MessageNotificationOutcome = 'sent' | 'failed' | 'skipped' | 'retry' | 'missing';

export function sendMessageNotification(deps: MessageNotificationDependencies) {
  return async (tx: Tx, job: MessageNotificationJob): Promise<MessageNotificationOutcome> => {
    const db = messageDb(tx);
    // A module that is off keeps its data and sends nothing; the row stays queued (ADR 0024).
    const grants = await db
      .selectFrom('app.tenant_module')
      .select('enabled')
      .where('module', '=', 'grants')
      .executeTakeFirst();
    if (grants?.enabled !== true) return 'skipped';

    const row = await db
      .selectFrom('grants.message_notification as n')
      .innerJoin('app.message as m', 'm.id', 'n.message_id')
      .innerJoin('app.message_thread as h', 'h.id', 'm.thread_id')
      .innerJoin('grants.application_message as l', 'l.thread_id', 'm.thread_id')
      .innerJoin('grants.application as a', 'a.id', 'l.application_id')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select([
        'n.status',
        'n.carries_text',
        'n.recipient_person_id',
        'm.thread_id',
        'm.body',
        'h.subject',
        'l.about',
        'a.id as application_id',
        'p.title as programme',
      ])
      .where('n.id', '=', job.notificationId)
      .forUpdate('n')
      .executeTakeFirst();
    if (row === undefined) return 'missing';
    if (row.status !== 'queued') return 'skipped';

    const { recipient_person_id: personId, thread_id: conversationId } = row;
    let code: DecisionEmailErrorCode | undefined;
    const there =
      personId !== null &&
      (await peopleOn(tx, row.application_id)).some((person) => person.personId === personId);
    const contact = there ? await contactDetails(tx, personId) : null;
    if (contact === null || personId === null) {
      code = 'no_address';
    } else {
      const replyTo = row.carries_text
        ? await replyAddressOf(tx, deps, conversationId, personId)
        : undefined;
      const { name: funder } = await db
        .selectFrom('app.tenant')
        .select('name')
        .executeTakeFirstOrThrow();
      const email = messageEmail({
        givenName: contact.givenName,
        portalBase: await portalBase(tx, deps.portalOrigin),
        applicationId: row.application_id,
        conversationId,
        funder,
        programme: row.programme,
        words: row.carries_text ? { subject: row.subject, body: row.body } : null,
        takesReplies: replyTo !== undefined,
        aboutAgreement: row.about === 'agreement',
      });
      const sent = await deps.sender.send({
        to: contact.email,
        subject: email.subject,
        text: email.text,
        requestId: job.requestId,
        conversation: {
          id: conversationId,
          automatic: false,
          ...(replyTo === undefined ? {} : { replyTo }),
        },
      });
      if (!sent.sent) code = sent.code;
    }
    if (code !== undefined && TRANSIENT.has(code)) return 'retry';

    await db
      .updateTable('grants.message_notification')
      .set((eb) =>
        code === undefined
          ? { status: 'sent', sent_at: eb.fn<Date>('now', []) }
          : { status: 'failed', error_code: code },
      )
      .where('id', '=', job.notificationId)
      .execute();
    return code === undefined ? 'sent' : 'failed';
  };
}
