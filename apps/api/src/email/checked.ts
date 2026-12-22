// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The one way to send a module's email to a person (ADR 0033). Inside the
// caller's tenant transaction it asks party whether the person may be
// contacted for this kind of message, reads the address from party, and only
// then sends; a marketing message carries the one-click unsubscribe headers
// and a transactional one carries none. A marketing message also ends with
// a visible unsubscribe link to the portal's page for the funder, so a
// person whose mail client shows no button can still stop it. A refusal sends nothing and answers
// with a skip code, a list of its own so a report can tell "not allowed"
// from "failed". Anything the check cannot tell is refused or failed, never
// sent. This only reads: it records no consent, suppression or decision. The
// caller records the answer on its outbox row. Logs carry codes and the
// request id only.

import type { Transaction } from '@pixel-scientists/db';
import type {
  MayContact,
  MayContactInput,
  MessageKind,
  SkipCode,
} from '@pixel-scientists/party/contracts';
import type { FastifyBaseLogger } from 'fastify';

import type { EmailFailureCode, Sender } from './sender.ts';
import { addressHash, type SuppressionKeys } from './suppression-hash.ts';
import { signUnsubscribeToken, type UnsubscribeKeys } from './unsubscribe-token.ts';

type Tx = Transaction<unknown>;

export interface CheckedDependencies {
  readonly sender: Sender;
  /** Codes and the request id only. */
  readonly logger: Pick<FastifyBaseLogger, 'info' | 'warn'>;
  /** Signs the unsubscribe token. Without it no marketing message is sent. */
  readonly keys?: UnsubscribeKeys;
  /** Hash the recipient's address into the unsubscribe token; the secret is the lead's setting. */
  readonly suppressionKeys?: SuppressionKeys;
  /** The applicant portal's origin, which an unsubscribe link goes to. */
  readonly portalOrigin: string;
  /** Party's server contract: the check, and the address with its tenant. */
  readonly contact: {
    mayContact(tx: Tx, input: MayContactInput): Promise<MayContact>;
    emailRecipient(tx: Tx, personId: string): Promise<{ tenantId: string; address: string } | null>;
  };
}

export interface CheckedMessage {
  readonly personId: string;
  readonly message: MessageKind;
  readonly subject: string;
  readonly text: string;
  /**
   * Marketing only: the funder's slug, for the visible link to the portal's
   * unsubscribe page at `/<slug>/unsubscribe`. A marketing message without one fails.
   */
  readonly portalSlug?: string;
  /**
   * A page of the funder's portal the message asks the person to open, such
   * as a form to answer: a path after the slug, starting with `/`. It goes
   * on a line of its own after the message, with the words before it. A
   * message with one and no slug fails.
   */
  readonly link?: { readonly words: string; readonly path: string };
  readonly requestId?: string;
}

/** A path inside the portal: segments of letters, digits, `-` and `_`. */
const PORTAL_PATH = /^(?:\/[A-Za-z0-9_-]+)+$/;

/** A funder's slug as the portal's paths hold it. */
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The words after a marketing message: the link, on a line of its own. */
export function unsubscribeFooter(link: string): string {
  return [
    '',
    '',
    '--',
    'You are getting this because you agreed to hear from us.',
    `To stop these emails, open this link: ${link}`,
  ].join('\n');
}

export type CheckedResult =
  | { sent: true }
  | { sent: false; skipped: true; code: SkipCode }
  | { sent: false; skipped: false; code: EmailFailureCode };

export function createCheckedSender(deps: CheckedDependencies) {
  return async function sendChecked(tx: Tx, input: CheckedMessage): Promise<CheckedResult> {
    const { requestId } = input;
    const skip = (code: SkipCode): CheckedResult => {
      deps.logger.info({ code, requestId }, 'An email was not allowed');
      return { sent: false, skipped: true, code };
    };
    const failed = (): CheckedResult => {
      deps.logger.warn({ code: 'failed', requestId }, 'An email was not sent');
      return { sent: false, skipped: false, code: 'failed' };
    };

    let recipient;
    try {
      const allowed = await deps.contact.mayContact(tx, {
        personId: input.personId,
        channel: 'email',
        message: input.message,
      });
      if (!allowed.allowed) return skip(allowed.code);
      recipient = await deps.contact.emailRecipient(tx, input.personId);
    } catch {
      return failed();
    }
    if (recipient === null) return skip('no_contact_point');

    let unsubscribe;
    let text = input.text;
    if (input.link !== undefined) {
      if (input.portalSlug === undefined || !SLUG.test(input.portalSlug)) return failed();
      if (!PORTAL_PATH.test(input.link.path)) return failed();
      text += `\n\n${input.link.words}: ${deps.portalOrigin}/${input.portalSlug}${input.link.path}`;
    }
    if (input.message.kind === 'marketing') {
      const { keys, suppressionKeys } = deps;
      if (keys === undefined || suppressionKeys === undefined) return failed();
      if (input.portalSlug === undefined || !SLUG.test(input.portalSlug)) return failed();
      try {
        unsubscribe = {
          origin: deps.portalOrigin,
          token: signUnsubscribeToken(keys, {
            tenantId: recipient.tenantId,
            personId: input.personId,
            purpose: input.message.purpose,
            channel: 'email',
            address: addressHash(suppressionKeys, recipient.tenantId, recipient.address),
          }),
        };
      } catch {
        return failed();
      }
      text += unsubscribeFooter(
        `${deps.portalOrigin}/${input.portalSlug}/unsubscribe?token=${unsubscribe.token}`,
      );
    }
    const sent = await deps.sender.send({
      to: recipient.address,
      subject: input.subject,
      text,
      ...(unsubscribe === undefined ? {} : { unsubscribe }),
      ...(requestId === undefined ? {} : { requestId }),
    });
    return sent.sent ? sent : { sent: false, skipped: false, code: sent.code };
  };
}

export type SendChecked = ReturnType<typeof createCheckedSender>;
