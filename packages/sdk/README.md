# The Fairfold client for TypeScript and JavaScript

A client for the Fairfold API, and a check for the webhooks it sends. Your
editor knows every route a client may call, what each takes and what it
answers. The client looks after access tokens, retries, keys for changes and
lists that come a page at a time.

It has no dependencies. It is tested on Node.js 26, and uses only `fetch`, Web
Crypto and other standard parts that Deno, Bun and most edge runtimes also have.
Do not use it in a web page: the client secret must stay on your server.

**Not published yet.** The package is not on a registry, and its licence is
still to be settled: [ADR 0044](../../docs/adr/0044-plugin-api-v1.md) plans MIT,
and until then it is AGPL-3.0-or-later like the rest of Fairfold. To try it, run
`pnpm --filter @pixel-scientists/sdk build` in a copy of this repository, then
`pnpm pack` in `packages/sdk`, and add the file that makes to your own project.

## Start

An administrator makes an API client in **Integrations**, chooses what it may
read and change, and gives you its id and its secret.

```ts
import { createClient } from '@pixel-scientists/sdk';

const fairfold = createClient({
  origin: 'https://console.example.org',
  clientId: process.env.FAIRFOLD_CLIENT_ID ?? '',
  clientSecret: process.env.FAIRFOLD_CLIENT_SECRET ?? '',
});

const { organisations } = await fairfold.get('/console/organisations', {
  query: { search: 'community trust' },
});
console.log(organisations.map(({ name }) => name));
```

Paths are written as the [OpenAPI document](../../apps/api/openapi.json) has
them. Give the parts in braces as `params`:

```ts
const submission = await fairfold.get('/console/submissions/{submissionId}', {
  params: { submissionId: '01a00000-0000-7000-8000-000000000001' },
});
console.log(submission.round);
```

Keep one client for the life of your program. It holds a token for as long as
the token lasts, and calls made at the same time share it.

Money is a whole number in the smallest unit of its currency, in a field whose
name ends in `Minor`, beside its `currency`: `{ amountMinor: 250000, currency:
'GBP' }` is £2,500. A moment is in UTC and ends in `Z`. A day, such as the day
an event starts, is written `2027-06-07` and has no time or zone.

## Read a whole list

`pages` fetches a page each time round the loop, and stops at the last. It takes
the lists that come in pages, and your editor offers no others.

```ts
for await (const page of fairfold.pages('/console/submissions', {
  query: { outcome: 'accepted' },
})) {
  for (const submission of page.submissions) console.log(submission.id);
}
```

Without this client, send `cursor` with the `nextCursor` of the page before, and
stop when `nextCursor` is `null`.

A few lists are not paged: events, mailings and stories come whole, up to 500
rows. When there were more, the answer says `truncated: true`, and the rows you
have are not all of them.

```ts
const { events, truncated } = await fairfold.get('/console/events');
if (truncated === true) console.warn('Only the first', events.length, 'events were sent.');
```

## Records that were merged

When staff merge two records of the same organisation or person, one is kept.
The list of organisations leaves the other out. Read by its id, it still
answers, with `mergedInto`: the id of the record that was kept. If you hold the
old id, read that one instead, and keep its id from then on.

```ts
let organisation = await fairfold.get('/console/organisations/{organisationId}', {
  params: { organisationId: '01a00000-0000-7000-8000-000000000005' },
});
if (organisation.mergedInto !== undefined) {
  organisation = await fairfold.get('/console/organisations/{organisationId}', {
    params: { organisationId: organisation.mergedInto },
  });
}
console.log(organisation.name);
```

## Change something

The administrator has to allow each kind of change.
[Change records through the API](../../modules/connect/docs/changing-records.md)
says what a client can change and what it never can.

```ts
const { id } = await fairfold.post('/console/crm/lists', {
  body: { name: 'Spring event guests' },
});
console.log(id);
```

Every change is sent with an `Idempotency-Key`, and again with the same key if
it has to be sent again, so a retry never makes a second record. That covers one
call. If your program may stop halfway and start the same change over, make the
key yourself, keep it with your own record, and give it each time. Fairfold
remembers a key for 24 hours.

```ts
const job = { key: crypto.randomUUID(), name: 'Autumn event guests' };
// Save the job before you send it, and send it with the same key after a restart.
await fairfold.post('/console/crm/lists', { body: { name: job.name }, key: job.key });
```

## When something goes wrong

| You get           | It means                                                                          |
| ----------------- | --------------------------------------------------------------------------------- |
| `ApiError`        | Fairfold refused. `status` and `problem` say why, in plain words                  |
| `ConnectionError` | Nothing answered, after every retry. `cause` is what stopped the last one         |
| `TypeError`       | The call was wrong before it was sent, such as a missing id or an `http:` address |

```ts
import { ApiError } from '@pixel-scientists/sdk';

try {
  await fairfold.post('/console/crm/lists', { body: { name: '' } });
} catch (error) {
  if (!(error instanceof ApiError) || error.status !== 400) throw error;
  for (const { field, message } of error.problem.errors ?? []) console.log(field, message);
}
```

If you ask for help, quote `problem.requestId`: whoever runs Fairfold can find
the request by it.

The client tries again by itself after a lost connection, a `429`, any `5xx`,
and a `409` that says the first request is still running. It waits as long as
`Retry-After` says. If the answer has no `Retry-After`, it waits up to half a
second, then up to one second, two, and so on. Nothing else is tried again,
because the answer would be the same.

## Settings

| Setting       | What it does                                                                            | Unless you say |
| ------------- | --------------------------------------------------------------------------------------- | -------------- |
| `retries`     | How many times to try again after the first                                             | 4              |
| `longestWait` | The longest to wait before trying again, in seconds. A longer `Retry-After` is an error | 120            |
| `timeout`     | How long one attempt may take, in seconds                                               | 30             |
| `fetch`       | Used in place of the global `fetch`, such as one that goes through your proxy           | `fetch`        |

Each call also takes a `signal`, which stops it and any retries:

```ts
await fairfold.get('/console/events', { signal: AbortSignal.timeout(5_000) });
```

## Receive webhooks

`readWebhook` checks that a message came from Fairfold and is recent, and gives
you the event with its type.
[Receive webhooks](../../modules/connect/docs/receiving-webhooks.md) has a whole
receiver and what to do about repeats, late messages and a new secret.

```ts
import { readWebhook } from '@pixel-scientists/sdk';

export async function received(request: Request): Promise<Response> {
  const event = await readWebhook({
    body: await request.text(),
    headers: request.headers,
    secrets: process.env.FAIRFOLD_WEBHOOK_SECRET ?? '',
  });
  if (event.type === 'grants.application_submitted.v1') console.log(event.data.applicationId);
  return new Response(null, { status: 204 });
}
```

## For whoever changes the API

The types come from `apps/api/openapi.json`, and nothing here is written by hand
for one route. After a change to a route a client may call, or to an event, run
`pnpm --filter @pixel-scientists/sdk generate`. The build fails until you do.
The examples in this file and in the webhook guide are type checked too.

The package imports nothing from the rest of the repository, and must stay that
way (ADR 0044).
