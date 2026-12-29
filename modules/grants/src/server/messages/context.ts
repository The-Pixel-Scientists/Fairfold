// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the message handlers read from the platform (ADR 0016, ADR 0033). A
// staff message queues the jobs that email it, in the request's transaction,
// so they commit or roll back with the message.

import type { Tx } from '../programme/tables.ts';
import type { NoteDependencies } from '../notes/context.ts';
import type { DroppedEmailDependencies } from './dropped.ts';

export interface MessageDependencies extends NoteDependencies {
  /**
   * Queues the job that sends one notification row's email (ADR 0009). The job holds the row's id
   * and nothing else. It answers whether a job was queued: false when one is already waiting.
   */
  queueNotification(
    tx: Tx,
    notificationId: string,
    by: { readonly requestId: string; readonly membershipId: string },
  ): Promise<boolean>;
}

/** What the conversation routes read besides: whether this server takes replies by email, and a dropped email. */
export interface ConversationDependencies extends MessageDependencies, DroppedEmailDependencies {
  readonly repliesByEmail: boolean;
}
