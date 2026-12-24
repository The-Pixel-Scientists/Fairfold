# ADR 0066: Changes through API clients

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner
- **Amends:** [ADR 0055](0055-integrations-as-built.md) (read only, the route
  mark), [ADR 0028](0028-idempotency-keys.md) (whose key, and on which methods),
  [ADR 0010](0010-authentication-security-rules.md) (the check on where a
  request comes from)

## Context

[ADR 0044](0044-plugin-api-v1.md) says what an API client is and which
permissions it may never hold. ADR 0055 built the half that reads. Funders also
need their own systems to send things in: an event system that knows who came, a
website that takes a new contact, a case system with this quarter's figures.
Issue #385 asks for that.

These do not move:

- no program awards, rejects, releases, pays, decides or changes access;
- a client reaches a route only if its contract says so, and only one tenant;
- the audit log says who did what, and can be believed.

## Decision

### What may be opened

- The permission catalogue marks a permission `client: true` where it reads, or
  `client: { with: <a permission to read> }` where it changes records. Five are
  marked for changes: `party.records.manage`, `crm.records.manage`,
  `crm.lists.manage`, `impact.results.manage` and `engage.events.manage`. A test
  holds the whole list, and the database holds a copy that another test compares.
- A client that may change something must also hold the permission to read it,
  because a change answers with the record.
- **Left out on purpose:** exchange rates and everything in Payments (money),
  assessments and submissions (they lead to a decision), due diligence
  (findings about people), Governance (the board's own record), and tasks (they
  belong to a member).
- The route's `outside` mark is now allowed on a console `POST`, `PUT` or
  `PATCH` whose permission is marked for changes. It is refused on a `DELETE`, a
  raw upload, a route that needs step-up and a restrictable record. An agent
  tool still wraps a `GET` and nothing else.
- A `POST` that only looks something up says `reads: true` in its mark. What it
  looks for is a name or another system's id, which must not be in a URL. It
  needs no key and no approver.

### Who answers for a change

- An administrator approves what a client may change by choosing it, with
  step-up. The client keeps that member as `changes_approved_by`. Choosing its
  permissions or its use of personal data again, or "Approve again" on the
  Integrations screen, names whoever did it.
- The audit event's actor is the client. The approver is beside it, in
  `origin_membership_id`, which already means "the member behind this" for a job.
- A record's own `created_by` and similar columns name the approver, since they
  point at a member and a person has to be answerable. A party's value history
  also has the client's id, so nobody reads the change as made by hand.
- **When the approver leaves, the client carries on** and the screen says it
  needs approving again. Stopping a funder's event system because someone in
  another team left would be a surprise, and an administrator can revoke a
  client in one step.

### A retry never makes a second record

- Every change by a client needs an `Idempotency-Key`, on `PUT` and `PATCH` as
  well as `POST`. Members' own `PUT` and `PATCH` are as they were.
- A key belongs to a member or to a client, never both, so two clients may send
  the same one. It stands for one route and one body for 24 hours.
- A retry answers with the record as it reads now. The first answer is not kept,
  because it would be personal data in a table nobody looks after.

### Letting a program past the browser check

A console change must come from the console's own origin, which is what stops
another site using a signed-in member's cookie. A program sends no origin. The
check lets a request through without one only when all of these are true:

- it has no `Origin` header, which a browser always sends on a change;
- it has an access token in our own form;
- it is on the console's host and its body is JSON;
- the route's contract is open to clients.

A request with such a token has its cookies ignored, so the token alone says who
is calling, and the policy checks it before anything runs.

## Alternatives considered

- **A separate `/v1` API for programs.** It would let us freeze it, but every
  change would exist twice, with two sets of rules to keep the same. ADR 0044
  already chose one set of contracts.
- **A service member for each client.** Columns that name a member would need no
  explaining. But a member can be given a role, sign in, be counted and be
  assigned work, and each of those would need an exception.
- **One switch, "may write".** Simple to explain and far too wide. A funder's
  event system has no reason to change an organisation's address.
- **Stop the client when its approver leaves.** Safer on paper. In practice
  something breaks weeks later with nobody expecting it.

## Consequences

- Opening another change means a mark in the catalogue, a mark on the route, a
  migration for the database's list, a reader for retries, and an example in the
  [developer guide](../../modules/connect/docs/changing-records.md). Tests fail
  until all of them are there.
- A leaked secret can now change records, not only read them. What limits it: 15
  minute tokens, the client's own request limit, a list of permissions that
  touches no money and no decision, and an audit log that names the client.
- Someone reading `created_by` in a warehouse or an export sees the approver. The
  audit log and the value history are where a program's work is told apart.
