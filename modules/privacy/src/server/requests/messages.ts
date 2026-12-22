// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the person and the funder write to each other about a request sent
// from the portal (migration 0410). A message never changes. One about an
// erased person cannot be written, and theirs read as empty.

import {
  MAX_REQUEST_MESSAGES,
  type RequestMessage,
  type RequestMessageInput,
  type StaffRequestMessages,
} from '../../contracts/index.ts';
import {
  isRefusedByState,
  iso,
  privacyDb,
  refusals,
  type Args,
  type PrivacyContext,
  type PrivacyDependencies,
  type ReplayArgs,
  type Tx,
} from '../context.ts';
import type { RequestParams } from './handlers.ts';
import { tellSender } from './notices.ts';
import { clockEnv, readRequestRow } from './read.ts';

/** A request's messages in the order they were written, each with who wrote it. */
export async function readMessages(tx: Tx, requestId: string) {
  const rows = await privacyDb(tx)
    .selectFrom('privacy.request_message')
    .select(['id', 'side', 'body', 'author_id', 'created_at'])
    .where('request_id', '=', requestId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    side: row.side as RequestMessage['side'],
    body: row.body ?? '',
    sentAt: iso(row.created_at),
    authorId: row.author_id,
  }));
}

/** Adds one message, with its audit event, which holds the side and never the words. */
export async function addMessage(
  deps: PrivacyDependencies,
  tx: Tx,
  context: PrivacyContext,
  message: { readonly requestId: string; readonly side: RequestMessage['side']; body: string },
): Promise<void> {
  const db = privacyDb(tx);
  const { count } = await db
    .selectFrom('privacy.request_message')
    .select((eb) => eb.fn.countAll<string>().as('count'))
    .where('request_id', '=', message.requestId)
    .executeTakeFirstOrThrow();
  if (Number(count) >= MAX_REQUEST_MESSAGES) throw deps.refuse(409, refusals.tooManyMessages);
  try {
    await db
      .insertInto('privacy.request_message')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        request_id: message.requestId,
        side: message.side,
        body: message.body,
        author_id: context.membership.id,
      }))
      .execute();
  } catch (error) {
    if (isRefusedByState(error)) throw deps.refuse(409, refusals.erased);
    throw error;
  }
  await context.audit.record({
    action: 'privacy.request_message.sent',
    entityId: message.requestId,
    changes: { 'privacy.request_message.side': { after: message.side } },
  });
}

export function messageHandlers(deps: PrivacyDependencies) {
  async function listRequestMessages({
    tx,
    input,
  }: Args<RequestParams>): Promise<StaffRequestMessages> {
    const { requestId } = input.params;
    const row = await readRequestRow(tx, requestId);
    if (row === undefined) throw deps.notFound();
    return {
      portal: row.sent_by !== null,
      messages: (await readMessages(tx, requestId)).map(({ authorId, ...message }) => ({
        ...message,
        membershipId: message.side === 'staff' ? authorId : null,
      })),
    };
  }

  async function writeRequestMessage(
    args: Args<RequestParams & { body: RequestMessageInput }>,
  ): Promise<StaffRequestMessages> {
    const { tx, context, input } = args;
    const { requestId } = input.params;
    // Locked, so the count of messages holds and a closing request settles first.
    const row = await readRequestRow(tx, requestId, 'update');
    if (row === undefined) throw deps.notFound();
    if (row.sent_by === null) throw deps.refuse(409, refusals.notFromPortal);
    await addMessage(deps, tx, context, { requestId, side: 'staff', body: input.body.body });
    const { today } = await clockEnv(deps, tx, context);
    await tellSender(deps, tx, context, { requestId, sentBy: row.sent_by, today });
    return listRequestMessages(args);
  }

  /** A replayed message answers with the messages as they read now, and writes nothing. */
  const replayRequestMessage = (args: ReplayArgs<RequestParams>) => listRequestMessages(args);

  return { listRequestMessages, writeRequestMessage, replayRequestMessage };
}
