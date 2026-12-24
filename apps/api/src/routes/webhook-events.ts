// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The events a webhook may be sent (ADR 0034, ADR 0044), and how the OpenAPI
// document describes them: under `webhooks`, each with the message a receiver
// gets. An event is there only if an API client could hold its read
// permission.

import { definedEvents, type EventDefinition } from '@pixel-scientists/domain/events';
import { clientGrantable } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

/** Each event whose read permission an API client may hold, by name. */
export const sendableEvents = (): EventDefinition[] =>
  definedEvents().filter(({ read }) => clientGrantable(read));

const messageSchema = ({ name, data }: EventDefinition) =>
  z.strictObject({
    id: z.uuid().describe('The same on every attempt: use it to drop a message you already have.'),
    type: z.literal(name),
    sequence: z.int().positive().describe('Counts up by event, and may skip numbers.'),
    occurredAt: z.iso.datetime(),
    data,
  });

const header = (name: string, description: string) => ({
  name,
  in: 'header',
  required: true,
  schema: { type: 'string' },
  description,
});

const parameters = [
  header('webhook-id', "The event's id."),
  header('webhook-timestamp', 'When this attempt was sent, in seconds since 1970.'),
  header(
    'webhook-signature',
    'One or more signatures with a space between them, each `v1,` and the base64 of an HMAC-SHA-256 over the id, the timestamp and the exact body, joined by full stops.',
  ),
];

/** The document's `webhooks`. */
export const documentedWebhooks = (): Record<string, object> =>
  Object.fromEntries(
    sendableEvents().map((event) => {
      const schema: Record<string, unknown> = z.toJSONSchema(messageSchema(event));
      // The document says which dialect it is written in once, for all of it.
      delete schema['$schema'];
      return [
        event.name,
        {
          post: {
            summary: `Sent to a client that may use ${event.read}`,
            tags: ['Webhooks'],
            parameters,
            requestBody: { required: true, content: { 'application/json': { schema } } },
            responses: { '2XX': { description: 'Received. Anything else is tried again.' } },
          },
        },
      ];
    }),
  );
