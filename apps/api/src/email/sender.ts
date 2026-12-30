// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sends plain-text email through the configured mail server, for the auth
// emails now and release emails later (ADR 0020). A delivery failure is an
// answer with a code, never a thrown error, and a log line carries the code
// and the request id only: not the recipient, subject, text or error message.
//
// The SMTP client itself is behind MailTransport (transport.ts).

import { idSchema } from '@pixel-scientists/domain';
import { apiBasePath } from '@pixel-scientists/domain/api';
import { emailSchema } from '@pixel-scientists/domain/auth';
import { confirmUnsubscribe, unsubscribeTokenSchema } from '@pixel-scientists/party/contracts';
import type { FastifyBaseLogger } from 'fastify';

import { hasControlCharacter, type SmtpSettings } from '../config.ts';

export const EMAIL_FAILURE_CODES = [
  'invalid_message',
  'connection_failed',
  'tls_failed',
  'timeout',
  'auth_failed',
  'rejected',
  'recipient_refused',
  'failed',
] as const;
export type EmailFailureCode = (typeof EMAIL_FAILURE_CODES)[number];

export type SendResult = { sent: true } | { sent: false; code: EmailFailureCode };

export interface Email {
  /** One address. It must pass `emailSchema` and hold no line break. */
  to: string;
  subject: string;
  text: string;
  /**
   * Marketing only: adds the RFC 8058 one-click unsubscribe headers. The sender builds their
   * values from a token of the strict character set and an https origin; no other header
   * can be added.
   */
  unsubscribe?: { origin: string; token: string };
  /**
   * The conversation the email is part of (ADR 0096). Its id makes the References header, by which
   * a mail program shows the conversation's emails together; `replyTo` is where a reply goes; and
   * an automatic one says so, so that no out-of-office reply answers it. Outside a conversation
   * every email but a mailing says so: a reply reaches only the address all mail is sent from.
   */
  conversation?: { id: string; replyTo?: string; automatic: boolean };
  /** Goes on the log line of a failure, so support can match it to the request. */
  requestId?: string;
}

export interface Sender {
  send(email: Email): Promise<SendResult>;
}

/** A message ready for the mail server. Plain text in UTF-8; nothing else can be sent. */
export interface MailMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
  /** The one https link of the List-Unsubscribe header; the transport adds both headers. */
  unsubscribeUrl?: string;
  /** Where a reply goes, when it is not the From address. */
  replyTo?: string;
  /** The id, without angle brackets, of the conversation the message is part of. */
  references?: string;
  /** Adds `Auto-Submitted: auto-generated` (RFC 3834). */
  automatic?: boolean;
}

/** Delivers one message, or throws the SMTP client's error. */
export interface MailTransport {
  deliver(message: MailMessage): Promise<void>;
}

const MAX_SUBJECT_LENGTH = 200;
const MAX_TEXT_LENGTH = 100_000;

function errorCode(error: unknown): string {
  if (typeof error !== 'object' || error === null) return '';
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : '';
}

function errorCommand(error: unknown): string {
  if (typeof error !== 'object' || error === null) return '';
  const { command } = error as { command?: unknown };
  return typeof command === 'string' ? command : '';
}

const CONNECTION_ERRORS = new Set([
  'ECONNECTION',
  'ESOCKET',
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'EDNS',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

/** Map an SMTP client's error to a code. The error's message is never used. */
export function failureCode(error: unknown): EmailFailureCode {
  const code = errorCode(error);
  if (code === 'ETIMEDOUT') return 'timeout';
  if (code === 'EAUTH') return 'auth_failed';
  if (code === 'EENVELOPE') {
    return errorCommand(error) === 'RCPT TO' ? 'recipient_refused' : 'rejected';
  }
  if (code === 'EMESSAGE') return 'rejected';
  if (code === 'ETLS' || /^(ERR_TLS|ERR_SSL|CERT_)/.test(code) || /CERT|SELF_SIGNED/.test(code)) {
    return 'tls_failed';
  }
  if (CONNECTION_ERRORS.has(code)) return 'connection_failed';
  return 'failed';
}

/** A body may hold line feeds and tabs. A bare carriage return could end the message early at a relay (SMTP smuggling). */
function isSafeBody(text: string): boolean {
  return !hasControlCharacter(text.replaceAll('\n', '').replaceAll('\t', ''));
}

/**
 * The unsubscribe link, on the API's path: a mail provider POSTs to it, and the edge sends only
 * `/api/` to the API. Undefined if the origin is not a bare https origin or the token is not valid.
 * `pnpm dev` serves the portal over http on a .localhost name, which never leaves the machine.
 */
function unsubscribeUrl(unsubscribe: NonNullable<Email['unsubscribe']>): string | undefined {
  const { origin, token } = unsubscribe;
  if (hasControlCharacter(origin) || !unsubscribeTokenSchema.safeParse(token).success) {
    return undefined;
  }
  try {
    const url = new URL(origin);
    const local = url.protocol === 'http:' && url.hostname.endsWith('.localhost');
    if ((url.protocol !== 'https:' && !local) || url.origin !== origin) return undefined;
    return `${origin}${apiBasePath}${confirmUnsubscribe.path}?token=${token}`;
  } catch {
    return undefined;
  }
}

/**
 * Domains that can never receive mail: the top-level names reserved for tests
 * and examples, and example.com, .net and .org (RFC 2606, RFC 6761).
 */
const TEST_DOMAIN = /(?:^|\.)(?:test|example|invalid|localhost|example\.(?:com|net|org))$/i;

/** Whether an address is at a domain reserved for tests and examples. */
export function isTestDomain(address: string): boolean {
  const domain = address.slice(address.lastIndexOf('@') + 1).replace(/\.$/, '');
  return TEST_DOMAIN.test(domain);
}

/** One address, safe in a header. */
const isAddress = (address: string): boolean =>
  !hasControlCharacter(address) &&
  address === address.trim() &&
  emailSchema.safeParse(address).success;

/** The conversation's id at the domain mail is sent from. No message holds it; every one refers to it. */
function conversationReference(from: string, id: string): string {
  const domain = /@([a-z0-9.-]+)>?\s*$/i.exec(from)?.[1] ?? 'localhost';
  return `conversation.${id}@${domain.toLowerCase()}`;
}

function isSendable(email: Email): boolean {
  const { conversation } = email;
  return (
    isAddress(email.to) &&
    (conversation === undefined ||
      (idSchema.safeParse(conversation.id).success &&
        (conversation.replyTo === undefined || isAddress(conversation.replyTo)))) &&
    email.subject !== '' &&
    email.subject.length <= MAX_SUBJECT_LENGTH &&
    !hasControlCharacter(email.subject) &&
    email.text !== '' &&
    email.text.length <= MAX_TEXT_LENGTH &&
    isSafeBody(email.text)
  );
}

export function createSender(
  settings: Pick<SmtpSettings, 'from' | 'skipTestDomains'>,
  logger: FastifyBaseLogger,
  transport: MailTransport,
): Sender {
  return {
    async send(email) {
      const requestId = email.requestId;
      const fail = (code: EmailFailureCode): SendResult => {
        logger.warn({ code, requestId }, 'An email was not sent');
        return { sent: false, code };
      };
      // Checked before connecting, on the raw values: emailSchema trims, and a
      // trailing line break must not pass as an address.
      if (!isSendable(email)) return fail('invalid_message');
      const link = email.unsubscribe === undefined ? undefined : unsubscribeUrl(email.unsubscribe);
      if (email.unsubscribe !== undefined && link === undefined) return fail('invalid_message');
      // Such an address can only bounce, and a relay counts every bounce
      // against the sender's name. The message counts as sent, so a demo's
      // synthetic people read as they would with real addresses.
      if (settings.skipTestDomains === true && isTestDomain(email.to)) {
        logger.info({ requestId }, 'An email to a test domain was not handed to the mail server');
        return { sent: true };
      }
      const { conversation } = email;
      const automatic = conversation?.automatic ?? link === undefined;
      try {
        await transport.deliver({
          from: settings.from,
          to: email.to,
          subject: email.subject,
          text: email.text,
          ...(link === undefined ? {} : { unsubscribeUrl: link }),
          ...(conversation === undefined
            ? {}
            : {
                references: conversationReference(settings.from, conversation.id),
                ...(conversation.replyTo === undefined ? {} : { replyTo: conversation.replyTo }),
              }),
          ...(automatic ? { automatic } : {}),
        });
        return { sent: true };
      } catch (error) {
        return fail(failureCode(error));
      }
    },
  };
}
