// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Checks that a webhook came from Fairfold and is recent (ADR 0034, in the
// Standard Webhooks form). Web Crypto makes the comparison, which takes the
// same time wherever a wrong signature first differs.

import { WebhookError } from './errors.ts';
import type { WebhookEvents } from './generated/api.ts';

export type WebhookEventName = keyof WebhookEvents;

/** A message, by the event it is about. */
export type WebhookEvent<Name extends WebhookEventName = WebhookEventName> = WebhookEvents[Name];

export interface WebhookRequest {
  /** The body exactly as it arrived. Parsing it and writing it out again changes it. */
  readonly body: string | Uint8Array;
  /** The request's headers: a `Headers`, or an object such as Node's `request.headers`. */
  readonly headers: Headers | Readonly<Record<string, string | readonly string[] | undefined>>;
  /** The signing secret. While you replace one, give both, and either will do. */
  readonly secrets: string | readonly string[];
  /** How far the message's time may be from this clock, in seconds. 300 unless you say. */
  readonly tolerance?: number;
}

const PREFIX = 'whsec_';
const VERSION = 'v1,';

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function bytes(base64: string): Uint8Array<ArrayBuffer> | undefined {
  if (!BASE64.test(base64)) return undefined;
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

function header(headers: WebhookRequest['headers'], name: string): string {
  const found =
    headers instanceof Headers
      ? headers.get(name)
      : Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
  if (typeof found !== 'string' || found === '') {
    throw new WebhookError('headers', `The request has no ${name} header.`);
  }
  return found;
}

function keyOf(secret: string): Promise<CryptoKey> {
  const raw = secret.startsWith(PREFIX) ? bytes(secret.slice(PREFIX.length)) : undefined;
  if (raw === undefined || raw.length === 0) {
    throw new TypeError(`A signing secret starts with ${PREFIX}, as Integrations showed it.`);
  }
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
}

function signed(id: string, timestamp: string, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const head = new TextEncoder().encode(`${id}.${timestamp}.`);
  const message = new Uint8Array(head.length + body.length);
  message.set(head);
  message.set(body, head.length);
  return message;
}

/**
 * The event a webhook carries, once its signature and its age are right.
 * Throws a WebhookError otherwise.
 *
 * A message can arrive more than once, so keep the `id` of each you have
 * dealt with and drop any you see again.
 */
export async function readWebhook(request: WebhookRequest): Promise<WebhookEvent> {
  const secrets = typeof request.secrets === 'string' ? [request.secrets] : request.secrets;
  const keys = await Promise.all(secrets.map(keyOf));
  if (keys.length === 0) throw new TypeError('A webhook needs a signing secret to check it with.');

  const id = header(request.headers, 'webhook-id');
  const timestamp = header(request.headers, 'webhook-timestamp');
  const signatures = header(request.headers, 'webhook-signature')
    .split(' ')
    .filter((signature) => signature.startsWith(VERSION))
    .map((signature) => bytes(signature.slice(VERSION.length)))
    .filter((signature) => signature !== undefined);
  if (!/^\d{1,12}$/.test(timestamp)) {
    throw new WebhookError('headers', 'The webhook-timestamp header is not a time.');
  }
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > (request.tolerance ?? 300)) {
    throw new WebhookError('time', 'The message is too old, or from the future.');
  }

  const body =
    typeof request.body === 'string' ? new TextEncoder().encode(request.body) : request.body;
  const message = signed(id, timestamp, body);
  const matches = await Promise.all(
    keys.flatMap((key) =>
      signatures.map((signature) => crypto.subtle.verify('HMAC', key, signature, message)),
    ),
  );
  if (!matches.includes(true)) {
    throw new WebhookError('signature', 'No signature was made with this secret.');
  }

  let event: unknown;
  try {
    event = JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new WebhookError('body', 'The message is not JSON.');
  }
  // Signed by Fairfold, so its shape is what the API document says, but the id it was signed under must be its own.
  if (typeof event !== 'object' || event === null || (event as { id?: unknown }).id !== id) {
    throw new WebhookError('body', 'The message is not the one its headers name.');
  }
  return event as WebhookEvent;
}
