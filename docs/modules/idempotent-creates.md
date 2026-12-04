# Idempotent creates

## What it is for

A person clicks "Submit" twice, or a network drops after the server saved the
record. Without protection, you get two records. An idempotent create route
makes a repeat of the same request return the first result instead of acting
again.

The design is in [ADR 0028](../adr/0028-idempotency-keys.md) (proposed).

## Today

In use on every create route in the API. `defineRoute()` refuses a create
route without it.

## How a module uses it

### 1. Mark the route

Add `idempotent: true` to the route contract. `checkRoute()` in
`packages/domain/src/api/route.ts` enforces these rules. `defineRoute()`
throws for a route that breaks them:

- A POST that answers 201 must be idempotent.
- Only a POST route is idempotent.
- An auth route is never idempotent.
- A one-click unsubscribe is never idempotent, because a mail client sends no
  key.

From `modules/grants/src/contracts/attachments/routes.ts`:

```ts
export const uploadAttachment = defineRoute({
  ...mine,
  method: 'POST',
  idempotent: true,
  path: '/portal/applications/:applicationId/fields/:fieldId/files',
  /* ... */
  responses: { 201: attachmentViewSchema },
});
```

A search or a read sent as a POST is not a create. Leave the marker off and
answer 200, so `call()` never retries it.

### 2. Give the route a replay reader

An idempotent route needs a `replay` function, and any other route must not
have one. It answers a repeat with the created record as it reads now,
through the same projection the route's read uses. From
`apps/api/src/modules.ts`:

```ts
route(programmeRoutes.createProgramme, grants.createProgramme, {
  replay: ({ tx, context, id }) =>
    grants.getProgramme({ tx, context, input: { params: { programmeId: created(id) } } }),
}),
```

`id` is the `id` of the first response. If your create answers with a
receipt instead, name the field `responseId`. If there is no id, the replay
reads the record by other fields, as the recorded-consent route does.

The replay must apply the read route's permission and scope. If the caller
can no longer read the record, the replay answers 404. It never returns the
stored body.

### 3. Send the key in the header

The key travels in the `Idempotency-Key` header and nowhere else. It is
never in the body, the query or the path. It is a version 4 or 7 UUID.

`call()` from `@pixel-scientists/domain/api` does this for you:

- It makes one key per call of an idempotent route.
- It retries the same call with the same key when the network fails or the
  gateway answers 502, 503 or 504, after 100 ms and then 300 ms.
- It puts the key it sent on the `ProblemError`. To retry a user's
  submission later, pass it back as `idempotencyKey`. Make one key per user
  submission, not one per click.

Do not generate keys by hand or reuse one for a different request.

## What the server does

`withIdempotencyKey()` in `apps/api/src/routes/idempotency.ts` runs in the
request's tenant transaction, after the policy check and before your handler.

- It reserves the key in `app.idempotency_key`. The key is unique per tenant,
  member and route, so another member's or another tenant's identical key is
  a new request.
- It stores a SHA-256 of the route and the validated request. Key order and
  spacing do not matter. It stores the status and the created id. It never
  stores a body or a value.
- A repeat with the same hash replays. The first create runs once.
- A repeat while the first is still running waits up to 5 seconds, then
  answers the in-progress problem.
- A handler that throws rolls the transaction back, reservation included, so
  a retry creates.
- Keys expire after 24 hours. The worker's idempotency purge deletes them.

Two problems, both 409, with fixed words that never repeat the key or any
value:

| Type                                    | Meaning                                                 |
| --------------------------------------- | ------------------------------------------------------- |
| `/problems/idempotency-key-reused`      | The same key came with a different request. Start again |
| `/problems/idempotency-key-in-progress` | The first request is still saving. Has `Retry-After: 5` |

## What it protects

| Rule   | How                                                                     |
| ------ | ----------------------------------------------------------------------- |
| Rule 2 | `app.idempotency_key` has RLS and is scoped to tenant, member and route |
| Rule 6 | The key, member and route come from the server's checks, not the body   |
| Rule 9 | A retry cannot repeat a named person's action, such as a release        |

What breaks if you go around it:

- A create route without the marker cannot be retried safely, so a double
  click creates two records. `defineRoute()` stops this.
- A key in the body or query ends up in logs and in the audit trail.
- A replay that returns the stored body shows a record to someone who may no
  longer read it.
- A handler that does work outside the transaction, such as sending an email
  in the request, repeats that work on a retry. Queue a job in the
  transaction instead.

## Before you merge

- [ ] Every POST that creates has `idempotent: true`.
- [ ] Every idempotent route has a `replay` that applies the read route's
      scope.
- [ ] The handler does all its writes in the request's transaction. Side
      effects go through a job queued in it.
- [ ] A concurrency test sends two identical requests together and shows one
      record is created. Copy the "two identical requests in flight" tests in
      `apps/api/src/routes/idempotency.integration.test.ts`.
- [ ] A test shows the same key with a different body gives the reused
      problem, and a failed handler frees the key.
