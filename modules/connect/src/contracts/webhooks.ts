// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Webhooks (ADR 0034, ADR 0044): a tenant's events sent to its own systems.
// A webhook belongs to one API client and names the events it receives; an
// event is sent only while that client holds the event's read permission.
// Each message carries ids only, in the envelope below, so a receiver reads
// current values through the API with its own permissions.
//
// Every message is signed with the webhook's own secret (HMAC-SHA-256 over
// the event id, a timestamp and the exact body), in the `webhook-id`,
// `webhook-timestamp` and `webhook-signature` headers. The secret is shown
// once when it is made. The delivery log holds codes, times and status
// codes: never a body, a header or the address beyond its host.

import { idSchema } from '@pixel-scientists/domain';
import { isEventName } from '@pixel-scientists/domain/events';
import { permissionSchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { connectMessages, says } from './messages.ts';
import { cursorSchema, listedOnce, timestampSchema } from './schemas.ts';

/** Webhooks a client may have. */
export const MAX_WEBHOOKS_PER_CLIENT = 20;
/** Event types a webhook may name. */
export const MAX_EVENT_TYPES = 50;
export const MAX_URL_LENGTH = 2000;
/** Attempts per delivery: at once, then after each wait in RETRY_WAITS_SECONDS (ADR 0034). */
export const MAX_ATTEMPTS = 8;
/** The waits before attempts 2 to 8: 1, 5 and 30 minutes, then 2, 6, 12 and 24 hours. */
export const RETRY_WAITS_SECONDS = [60, 300, 1800, 7200, 21_600, 43_200, 86_400] as const;
/** A webhook whose deliveries have all failed for this many days is switched off (ADR 0044). */
export const DISABLE_AFTER_DAYS = 3;
/** How long a receiver has to answer, in milliseconds. */
export const DELIVERY_TIMEOUT_MS = 10_000;
/** How far a receiver's clock may differ from a message's timestamp, in seconds. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;
/** How long the delivery log is kept, in days. */
export const DELIVERY_LOG_DAYS = 30;
/** How long the secret before a rotation still signs, in hours. */
export const SECRET_OVERLAP_HOURS = 24;

/**
 * Whether a web address may receive webhooks: `https`, with a host, and no
 * user name, password or fragment. The dispatcher checks where it resolves
 * at every attempt (ADR 0010); nothing here says the host is reachable.
 */
export function isWebhookUrl(value: string): boolean {
  if (value.length > MAX_URL_LENGTH || /[\s\\]/.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.hostname !== '' &&
    url.username === '' &&
    url.password === '' &&
    url.hash === '' &&
    !value.includes('#')
  );
}

const urlSchema = z.string().refine(isWebhookUrl, says(connectMessages.url));

const eventTypeSchema = z
  .string()
  .max(100)
  .refine(isEventName, { ...says(connectMessages.eventType), abort: true });

const eventTypesSchema = z
  .array(eventTypeSchema)
  .min(1, says(connectMessages.eventTypes))
  .max(MAX_EVENT_TYPES, says(connectMessages.eventTypes))
  .refine(...listedOnce);

/** Making a webhook for a client. */
export const webhookInputSchema = z.strictObject({
  clientId: idSchema,
  url: urlSchema,
  eventTypes: eventTypesSchema,
});

export type WebhookInput = z.infer<typeof webhookInputSchema>;

/** Changing a webhook: its address, its events, and whether it is paused. */
export const webhookUpdateSchema = z.strictObject({
  url: urlSchema,
  eventTypes: eventTypesSchema,
  paused: z.boolean(),
});

export type WebhookUpdate = z.infer<typeof webhookUpdateSchema>;

/**
 * `active` sends; `needs_secret` has no signing secret yet; `paused` was
 * paused by an administrator; `disabled` was switched off after 3 days of
 * failed deliveries, and an administrator switches it back on by unpausing.
 */
export const webhookStatuses = ['active', 'needs_secret', 'paused', 'disabled'] as const;

export type WebhookStatus = (typeof webhookStatuses)[number];

export const webhookSchema = z.object({
  id: idSchema,
  clientId: idSchema,
  url: z.string(),
  eventTypes: z.array(z.string()),
  status: z.enum(webhookStatuses),
  /** When the signing secret was last made; null before the first. */
  secretRotatedAt: timestampSchema.nullable(),
  disabledAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Webhook = z.infer<typeof webhookSchema>;

export const webhookListSchema = z.object({ webhooks: z.array(webhookSchema) });

export type WebhookList = z.infer<typeof webhookListSchema>;

/** A new signing secret, with its value this once. */
export const webhookSecretSchema = z.object({ secret: z.string(), rotatedAt: timestampSchema });

export type WebhookSecret = z.infer<typeof webhookSecretSchema>;

/**
 * `skipped` was never sent, or stopped being sent: the client may no longer
 * read the event, the webhook was paused, switched off or removed, or the
 * event passed its retention.
 */
export const deliveryStates = ['pending', 'delivered', 'failed', 'skipped'] as const;

export type DeliveryState = (typeof deliveryStates)[number];

/** Why an attempt did not succeed, or why a delivery was skipped. Codes only, never a message from the receiver. */
export const deliveryCodes = [
  'timeout',
  'connection_failed',
  'address_refused',
  'tls_failed',
  'redirect',
  'http_error',
  'permission_lost',
  'record_unreachable',
  'event_gone',
  'webhook_stopped',
] as const;

export type DeliveryCode = (typeof deliveryCodes)[number];

export const deliveryAttemptSchema = z.object({
  number: z.int().min(1).max(MAX_ATTEMPTS),
  at: timestampSchema,
  /** The receiver's HTTP status, when it answered. */
  httpStatus: z.int().min(100).max(599).nullable(),
  durationMs: z.int().min(0),
  code: z.enum(deliveryCodes).nullable(),
});

export type DeliveryAttempt = z.infer<typeof deliveryAttemptSchema>;

export const deliverySchema = z.object({
  id: idSchema,
  eventId: idSchema,
  eventType: z.string(),
  sequence: z.int().positive(),
  state: z.enum(deliveryStates),
  /** Why it was skipped, or why the last attempt failed. */
  code: z.enum(deliveryCodes).nullable(),
  nextAttemptAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  attempts: z.array(deliveryAttemptSchema),
});

export type Delivery = z.infer<typeof deliverySchema>;

export const deliveryQuerySchema = z.strictObject({
  state: z.enum(deliveryStates).optional(),
  cursor: cursorSchema.optional(),
});

export type DeliveryQuery = z.infer<typeof deliveryQuerySchema>;

export const deliveryPageSchema = z.object({
  deliveries: z.array(deliverySchema),
  nextCursor: cursorSchema.nullable(),
});

export type DeliveryPage = z.infer<typeof deliveryPageSchema>;

/** An event a webhook may name, with the permission its client must hold to receive it. */
export const eventTypeListSchema = z.object({
  eventTypes: z.array(z.object({ name: z.string(), read: permissionSchema })),
});

export type EventTypeList = z.infer<typeof eventTypeListSchema>;

/**
 * What a webhook sends (ADR 0034): the event's id, which a receiver uses to
 * drop duplicates, its versioned name, the tenant's number for it, when it
 * happened, and its ids-only data. No tenant, member or request id: the
 * webhook already belongs to one tenant.
 */
export interface WebhookEnvelope {
  readonly id: string;
  readonly type: string;
  readonly sequence: number;
  /** An RFC 3339 timestamp. */
  readonly occurredAt: string;
  readonly data: Readonly<Record<string, unknown>>;
}
