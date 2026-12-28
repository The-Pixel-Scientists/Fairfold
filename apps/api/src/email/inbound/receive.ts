// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The mail relay's route (#212, ADR 0062). The relay posts each message sent
// to a logging address, or to somebody's reply address in a conversation, with the envelope recipient, and its own secret as a
// bearer token. A wrong secret is refused; after that, every outcome answers
// 202 alike, so the route tells a caller nothing about which addresses are
// live. A message for a logging address is kept only when the relay's own Authentication-Results
// header vouches for the domain in its From address (DMARC, or a DKIM
// signature of that domain or a parent): anyone can write any From address,
// and the job trusts it to name a member of the team. The approved function
// crm.receive_logged_email() keeps it, with no tenant set; the job that logs
// it is then sent in the tenant it found. A reply is kept either way
// (ADR 0096): its job judges the sender, and holds one it cannot vouch for
// until staff look, so that nothing said to a funder is lost unseen.

import { createHash, timingSafeEqual } from 'node:crypto';

import { receiveLoggedEmail } from '@pixel-scientists/crm/contracts';
import type { Kysely } from '@pixel-scientists/db';
import { defineQueue, sendJob, type JobSender } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { trustedTenantId } from '../../../../../packages/db/src/tenant-context.ts';
import type { InTenant } from '../../database.ts';
import { ApiError } from '../../problems.ts';
import { route, type Route } from '../../routes/register.ts';
import { senderVouched } from './authentication.ts';
import { messageHeaders, readMailboxes, UnreadableMessage } from './mime.ts';

/** The job that logs a tenant's waiting messages (migration 0295). Its slot is a request or fan-out id. */
export const mailLogQueue = defineQueue(
  'crm.mail_log',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

/** The job that reads a tenant's waiting replies (migration 0491). Its slot is as above. */
export const replyMailQueue = defineQueue(
  'grants.reply_mail',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

/** The address for a token, a logging one or a reply one, at this server's domain. */
export const tokenAddress = (
  settings: Pick<InboundMailSettings, 'domain' | 'localPart'>,
  token: string,
) => `${settings.localPart}+${token}@${settings.domain}`;

export interface InboundMailSettings {
  readonly secret: { reveal(): string };
  readonly domain: string;
  readonly localPart: string;
  readonly authservId: string;
}

export interface ReceiveDependencies {
  readonly settings: InboundMailSettings;
  /** The `app_api` pool with no tenant set. */
  readonly pool: Kysely<unknown>;
  readonly inTenant: InTenant;
  readonly jobs: JobSender;
}

const digest = (text: string) => createHash('sha256').update(text).digest();

/** Whether the header is `Bearer <secret>`, compared in constant time. */
export function bearerMatches(header: string | undefined, secret: string): boolean {
  const match = /^Bearer ([\x21-\x7e]{1,512})$/.exec(header ?? '');
  return match?.[1] !== undefined && timingSafeEqual(digest(match[1]), digest(secret));
}

/**
 * The token of a logging address (16 letters) or a reply address (32) on this server's domain, or
 * null for any other address.
 */
export function addressToken(
  recipient: string,
  settings: Pick<InboundMailSettings, 'domain' | 'localPart'>,
): string | null {
  const address = recipient
    .trim()
    .replace(/^<(.*)>$/, '$1')
    .toLowerCase();
  const at = address.lastIndexOf('@');
  if (at < 0 || address.slice(at + 1) !== settings.domain) return null;
  const local = address.slice(0, at);
  const prefix = `${settings.localPart}+`;
  if (!local.startsWith(prefix)) return null;
  const token = local.slice(prefix.length);
  return /^(?:[a-z2-7]{16}|[a-z2-7]{32})$/.test(token) ? token : null;
}

const isReplyToken = (token: string) => token.length === 32;

/** Whether the relay vouches for the message's From address. */
export function vouchedFor(bytes: Uint8Array, authservId: string): boolean {
  try {
    const headers = messageHeaders(bytes);
    const from = readMailboxes(headers.find((field) => field.name === 'from')?.value);
    return from.length === 1 && from[0] !== undefined
      ? senderVouched(headers, authservId, from[0].address)
      : false;
  } catch (error) {
    if (error instanceof UnreadableMessage) return false;
    throw error;
  }
}

export function inboundMailRoutes(deps: ReceiveDependencies): readonly Route[] {
  const { settings } = deps;
  return [
    route(
      receiveLoggedEmail,
      async ({ context, input, authorization }) => {
        if (!bearerMatches(authorization, settings.secret.reveal())) {
          throw new ApiError(401, undefined, { reason: 'relay_secret' });
        }
        const token = addressToken(input.body.recipient, settings);
        if (token === null) return undefined;
        const bytes = Buffer.from(input.body.message, 'base64');
        if (bytes.length === 0) return undefined;
        const queue = isReplyToken(token) ? replyMailQueue : mailLogQueue;
        if (queue === mailLogQueue && !vouchedFor(bytes, settings.authservId)) return undefined;
        const row = await deps.pool
          .selectNoFrom((eb) =>
            eb
              .fn<string | null>('crm.receive_logged_email', [
                eb.val(token),
                eb.val(bytes),
                eb.val(context.requestId),
              ])
              .as('tenant'),
          )
          .executeTakeFirstOrThrow();
        if (row.tenant === null) return undefined;
        // The tenant whose own address token the relay's message named (ADR 0062).
        await deps.inTenant(trustedTenantId(row.tenant), (tx) =>
          sendJob(
            tx,
            queue,
            { slot: context.requestId },
            { sender: deps.jobs, requestId: context.requestId, causingUserId: null },
            { singletonOn: ['slot'] },
          ),
        );
        return undefined;
      },
      // The contract's base64 of 15 MiB, and the rest of the JSON.
      { bodyLimit: 21 * 1024 * 1024 },
    ),
  ];
}
