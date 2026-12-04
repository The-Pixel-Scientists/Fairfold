# Events and the outbox

## What it is for

An event tells other modules that a fact happened, such as an application
being submitted. Use one when another module needs to react. Do not call into
another module's tables.

Every event is a fact in one tenant. It carries ids, codes and times only.
The design is in [ADR 0034](../adr/0034-event-outbox.md) (proposed) and
[ADR 0016](../adr/0016-modular-suite-and-shared-warehouse.md) (proposed). The
jobs underneath are in [ADR 0009](../adr/0009-background-jobs.md).

## Today

- `publish()` writes the outbox row and sends the subscribers' jobs. Grants
  publishes `grants.application_submitted.v1` and
  `grants.decision_released.v1`. The approval service publishes
  `platform.approval_decided.v1`.
- Assure subscribes and handles `grants.application_submitted.v1`.
- Crm declares subscriptions and has timeline handlers. They are not wired
  into the worker yet.
- The outbox relay moves events to consumers in order, and keeps a cursor per
  consumer. The only consumer is `probe`, which does nothing. Webhooks will
  be a consumer when the connect module arrives. They do not exist yet.
- Replay is written (`replayConsumer()` in
  `apps/api/src/worker/outbox/replay.ts`), but no operator command calls it
  yet.

## How a module uses it

### 1. Define the event

Define it once, in your contracts, with `defineEvent()` from
`@pixel-scientists/domain/events`. From
`modules/grants/src/contracts/events/events.ts`:

```ts
export const applicationSubmitted = defineEvent('grants.application_submitted.v1', {
  read: 'grants.applications.read',
  data: z.strictObject({
    applicationId: idSchema,
    roundId: idSchema,
    programmeId: idSchema,
    organisationId: idSchema,
    applicantPersonId: idSchema,
    route: submissionRouteSchema,
    timing: z.enum(Object.keys(submissionTimings) as [SubmissionTiming, ...SubmissionTiming[]]),
    submittedAt: timestamp,
  }),
});
```

- The name is `<module>.<fact>.v<n>`: a past-tense fact in snake case, with a
  version.
- `read` is the permission needed to read the event, for later feeds.
- The payload may hold only ids, enums, integers and timestamps.
  `defineEvent()` throws for anything else. There is nowhere to put a name, an
  email address, an answer or free text. That is the pg-boss exception in
  rule 2, and it is checked at definition time.
- Do not publish a value that is private until released. Grants' decision
  event carries no outcome. A subscriber reads the outcome through grants'
  contract, which checks the decision is released (rule 8).
- A change is a new version beside the old one. Never edit a published event.
  Redefining a name with a different shape throws.

### 2. Publish in your transaction

Call `publish()` from `@pixel-scientists/db/jobs`, as the last write of the
transaction that made the change. The API's wiring passes your module a
`publish` function. This is `apps/api/src/grant-events.ts`:

```ts
export function publishGrantsEvent(sender: JobSender): GrantsDependencies['publish'] {
  return (tx, event, data, { requestId, membershipId }) =>
    publish(tx, event as EventDefinition, data, {
      sender,
      requestId,
      causingUserId: membershipId,
      causedBy: membershipId,
    });
}
```

- The outbox row and the jobs commit together, or neither exists. A rollback
  removes both.
- `publish()` reads the tenant from the transaction. It takes no tenant
  argument and refuses when none is set.
- The database numbers each event, per tenant, and times it.
- Only `publish()` writes `app.event_outbox`. Never name the table in your
  code.
- Events are kept for 90 days.

### 3. Subscribe

Declare which events your module listens to, once, with
`defineSubscriptions()`. It throws for an event nobody has defined.

```ts
defineSubscriptions('assure', [applicationSubmitted.name]);
```

Each subscribing module has one queue, `events.<module>`, created in a
migration. A new subscriber needs a migration for its queue.

Write the handler with `defineEventHandler()` from
`@pixel-scientists/db/jobs`. It parses the envelope with `parseEvent()` and
checks that the event's tenant is the transaction's tenant. Your handler
then:

- **Skips tenants where your module is off.** Check the switch and write
  nothing. Turning the module on later does not backfill.
- **Is idempotent.** Delivery is at least once. A repeated event must change
  nothing. Crm's timeline uses a unique key on the event.
- **Reads current state through the owner's contract.** Do not trust the
  payload beyond its ids. Grants' read contract returns what is true now, so
  a decision that is not released adds nothing.
- **Handles a missing source.** Fail the job with the `not_found` code. Do
  not retry it. A job fails with a code only, never a message or a value.
- **Never decides.** A handler may record and remind. It never rejects,
  awards or pays (rule 9).

### 4. Ordering, cursors and replay

- Events are ordered per tenant by their sequence number. There is no order
  across tenants.
- The relay sends each tenant one batch of at most 100 events per consumer,
  and moves the consumer's cursor in the same transaction as the sends. A
  crash redelivers. It never skips.
- A gap in the numbers is passed and logged with the code `sequence_gap`.
  An event that does not match its contract stops the relay for that
  consumer, with a logged code.
- A replay moves a consumer's cursor back, never forward and never before
  the oldest event kept. It writes `platform.event_cursor.rewound`, with the
  consumer and the range, never an event's contents.
- A new consumer code needs a migration for the code and the queues, and a
  line in `apps/api/src/worker/outbox/consumers.ts`.

## What it protects

| Rule   | How                                                                                                                          |
| ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Rule 2 | `app.event_outbox` has RLS. The job payload holds ids only. The tenant comes from the transaction and the database checks it |
| Rule 4 | A replay is audited                                                                                                          |
| Rule 8 | A private fact is not in the payload. Subscribers read it through the owner's contract                                       |
| Rule 9 | Handlers record and remind. They never decide                                                                                |

What breaks if you go around it:

- A job payload with an email address in it breaks the pg-boss exception and
  copies personal data into a table that erasure cannot reach.
- Publishing after the commit can lose the event, or send an event for a
  change that rolled back.
- A handler that trusts the payload can act on a decision that was never
  released.
- A handler that is not idempotent doubles its effect on a redelivery.
- Calling another module's tables directly instead of its contract breaks
  the module boundary in ADR 0016.

## Before you merge

- [ ] The event is defined once, in your contracts, with a versioned name and
      a `read` permission.
- [ ] The payload holds only ids, enums, integers and timestamps, and nothing
      private until released.
- [ ] `publish()` is the last write of the publisher's transaction.
- [ ] Subscriptions are declared once. A migration adds the queue for a new
      subscriber.
- [ ] The handler checks the module switch, is idempotent and reads current
      state through the owner's contract.
- [ ] A test replays an event and shows nothing changes the second time.
- [ ] A test shows the handler writes nothing for a tenant where the module
      is off.
