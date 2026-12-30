# Receive webhooks

Fairfold can tell one of your own systems when something happens, such as an
application being submitted. It sends a `POST` to an address you give, soon
after the event.

This guide is for the person who writes the system that receives them. The
[OpenAPI document](../../../apps/api/openapi.json) lists every event under
`webhooks`, with the message each one sends.

## Set one up

An administrator opens **Integrations**, chooses your API client, adds a webhook
with your address and the events you want, and makes a **signing secret**, which
is shown once. The address must start with `https://` and be on the public
internet.

A client is sent an event only while it may read what the event is about.

## What arrives

```json
{
  "id": "01a00000-0000-7000-8000-0000000000e1",
  "type": "grants.decision_released.v1",
  "sequence": 42,
  "occurredAt": "2026-12-22T09:00:00.000Z",
  "data": {
    "decisionId": "01a00000-0000-7000-8000-000000000001",
    "applicationId": "01a00000-0000-7000-8000-000000000002",
    "roundId": "01a00000-0000-7000-8000-000000000003",
    "organisationId": null,
    "recipientPersonId": "01a00000-0000-7000-8000-000000000004",
    "releasedAt": "2026-12-22T09:00:00.000Z"
  }
}
```

A message carries ids and dates, never a name, an answer or a decision's
wording. Use your API client to read what you need. What you read is the record
as it is now, which is usually what you want.

## Check every message

Anyone can send a request to your address, so check each one before you act on
it. With [the TypeScript client](../../../packages/sdk/README.md):

```ts
import { createServer } from 'node:http';
import { readWebhook, WebhookError, type WebhookEvent } from '@pixel-scientists/sdk';

const MOST_BYTES = 100_000;
const seen = new Set<string>();

function handle(event: WebhookEvent): void {
  if (event.type === 'grants.application_submitted.v1') {
    console.log('Submitted:', event.data.applicationId);
  }
}

createServer((request, response) => {
  const answer = (status: number) => response.writeHead(status).end();
  void (async () => {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of request as AsyncIterable<Buffer>) {
      size += part.length;
      if (size > MOST_BYTES) return answer(413);
      parts.push(part);
    }
    const event = await readWebhook({
      body: Buffer.concat(parts),
      headers: request.headers,
      secrets: (process.env.FAIRFOLD_WEBHOOK_SECRETS ?? '').split(' '),
    });
    if (!seen.has(event.id)) {
      handle(event);
      seen.add(event.id);
    }
    return answer(204);
  })().catch((error: unknown) => answer(error instanceof WebhookError ? 400 : 500));
}).listen(8080);
```

This one forgets what it has seen when it stops. Keep the ids in your database.

In another language, use a [Standard Webhooks](https://www.standardwebhooks.com/)
library, or do what it does:

1. Take the body exactly as it arrived. Parsing it and writing it out again
   changes it.
2. Join `webhook-id`, `webhook-timestamp` and the body with full stops.
3. Take the part of the secret after `whsec_`, decode it from base64, and use it
   as the key of an HMAC-SHA-256 over that text.
4. Compare the result, in base64, with each signature in `webhook-signature`.
   They have a space between them, and each starts with `v1,`. Use a comparison
   that takes the same time whatever it is given.
5. Refuse a message whose `webhook-timestamp` is more than five minutes from your
   own clock. It is the time the message was sent, in whole seconds since the
   start of 1970 in UTC, and each attempt has a new one.

## Answer quickly

Answer with any `2xx` status within 10 seconds. If the work takes longer, save
the message, answer, and do the work afterwards. A redirect counts as a failure.

After anything else, Fairfold sends the message again after 1, 5 and 30 minutes,
then 2, 6, 12 and 24 hours. That is eight attempts over about two days. If every
message to a webhook fails for three days, Fairfold switches it off, and an
administrator can switch it back on.

- **The same message can come more than once.** Its `id` stays the same. Keep the
  ids you have dealt with, and answer a repeat with a `2xx`.
- **Messages can come out of order.** `sequence` goes up with each event. It also
  skips numbers, so a gap does not mean you missed one.

The delivery log in Integrations shows each attempt for 30 days, what your
system answered, and **Send again** beside each message. Fairfold keeps an event
for a limited time, and cannot send it again after that.

## Replace the secret

Make a new secret in Integrations when someone leaves, or if it may have been
seen. For 24 hours Fairfold signs each message with both secrets, so you can
change over without missing one:

1. Make the new secret.
2. Give your receiver the new secret. `readWebhook` takes a list, so you can give
   it both.
3. Once you have received a message with the new one, remove the old one. Do it
   within the 24 hours if the old secret may have been seen: your receiver
   accepts it for as long as you list it.
