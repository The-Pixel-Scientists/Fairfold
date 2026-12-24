# ADR 0055: Integrations as built: API clients, tokens and webhook delivery

- **Status:** proposed
- **Date:** 2026-12-06
- **Deciders:** Aaron Gardner

## Context

[ADR 0044](0044-plugin-api-v1.md) settles how outside systems reach
Fairfold: out of process only, as API clients that hold permissions from
the catalogue, with signed webhooks from the event outbox
([ADR 0034](0034-event-outbox.md)). It leaves the build to `connect`.
Building the first slice raised questions the two ADRs do not answer. This
ADR records the answers, so the code and the ADRs agree and the next slice
does not reopen them.

Nothing here changes what ADR 0044 or ADR 0034 decided. Where the build
does less than they allow, this ADR says so.

## Options considered

1. **Follow ADR 0044 to the letter in every detail,** including a new
   actor kind in the audit table and a look-up of credentials across
   tenants. Each needs a wider change to the platform than the slice
   warrants: every reader, policy and trigger that names the actor, and a
   new `SECURITY DEFINER` function.
2. **Build the same guarantees with the platform's existing patterns,**
   and write down each place the shape differs. Chosen.

## Decision

Option 2. The decisions, in the order a request meets them.

### What a client may call

- **Read only in v1.** A client reaches a console `GET` route and nothing
  else. Writes through a client wait for a later ADR.
  [ADR 0066](0066-changes-through-api-clients.md) is that ADR.
- **The route's mark is the second control.** ADR 0044 marks permissions a
  client may hold. A route must also carry `outside` in its contract, with
  the most sensitive classification its response carries
  (`internal` or `personal`). A route without the mark refuses every
  client, whatever it holds. The mark is reviewed with the contract, and
  the route rules refuse it on anything but a console read whose
  permission is outside the rule-9 set and needs no step-up.
- **The ceiling is per route, not per field.** A client whose ceiling is
  `internal` is refused the whole of a route marked `personal`. Leaving
  fields out one by one would need every handler to know its caller, and
  one mistake would leak. Special category data has no mark, so no route
  that carries it can be opened this way.
- **Marking a route is a review of its handler.** The handler must not
  depend on who the member is beyond their permissions, because a client
  is no member. The first two routes marked are the staff list of
  submissions (`internal`) and one submission (`personal`). The OpenAPI
  document shows the mark as `x-api-client`.

### Credentials

- **A credential names its tenant.** A client secret is `fcs_` and an
  access token `fct_`, each followed by the tenant's id and 32 random
  bytes, in base64url. The API reads the tenant from the credential, opens
  a transaction in that tenant, and looks the credential's SHA-256 hash up
  there under row-level security. A credential forged with another
  tenant's id finds nothing. This avoids a function that reads every
  tenant's credentials, and adds no database role or `SECURITY DEFINER`
  function. The tenant id in a credential is a hint for the look-up and
  never an authority by itself.
- **Secrets are shown once,** by a route of their own that answers 200,
  never in the answer of an idempotent create, which a replay would have
  to store. A client has at most two secrets in use, so one can replace
  the other without a gap. A secret lasts 365 days.
- **The token route is OAuth's client credentials grant,** at
  `POST /public/oauth/token`, with the client's id and secret in a
  urlencoded form. A server sends no `Origin`, so this one route is exempt
  from the Origin check, as the one-click unsubscribe is: a browser always
  sends `Origin` with a cross-site POST, so the exemption opens nothing to
  one. Every refusal is the same 401. A token lasts 15 minutes and is
  stored as a hash. Refusals are problem details, as everywhere in the
  API, not OAuth's error object.
- **A token stands where a session does.** A request with
  `Authorization: Bearer fct_...` is a client's and nothing else: its
  cookies are not read. The policy checks a client first and lets it
  reach only marked routes. What a client may read is looked up at every
  request, so a change or a revocation takes effect on the next one.
- **Limits.** The request limits count a client as they count a member:
  per client, in the general bucket.

### Audit

- **A client's event is stored as a system event that names the client**
  (`app.audit_event.client_id`, migration 0186), as a job's event names
  its job (migration 0037). The audit log shows its actor as the client.
  ADR 0044 asks for "a new actor kind beside members and the system". The
  reader sees one. The stored `actor_kind` stays `system`, so no policy,
  trigger or other reader of the actor changes. The subject access export
  still names such an event's actor as the system.
- Issuing a token is not audited: a working client asks for one every 15
  minutes. The client's `last_used_at` records the latest.

### Webhooks

- **A webhook belongs to one client** and is sent an event only while that
  client holds the event's read permission. Only events whose read
  permission a client may hold can be named. Today those are an
  application being submitted and a decision being released.
- **Signing secrets are sealed,** with AES-256-GCM under a key derived
  from `TPS_CONNECT_SECRET`, which is versioned. The API writes a sealed
  secret and has no grant to read one back. Only the worker reads them, to
  sign. Without the setting the routes still manage clients and webhooks,
  and making a signing secret is refused in plain words. After a rotation
  the secret before it signs too for 24 hours.
- **Delivery.** The outbox gains a `webhooks` consumer. It makes one
  delivery for each webhook that names the event, once, and a send job
  makes one attempt. Retries follow ADR 0034's waits, scheduled by the job
  itself. A send reads the webhook, its client and the event again at
  every attempt, so a pause, a revocation or a lost permission stops it
  with a code. A redirect is never followed, and nothing of an answer is
  kept but its status.
- **Switch-off.** A webhook whose deliveries have failed for three days is
  switched off, and the audit log says so with the job as the actor. An
  administrator switches it back on.
- **Retention.** The delivery log is kept for 30 days and tokens until
  they run out. A daily job removes both.

### Left for later

- **`record_unreachable`.** ADR 0044 asks that a client is sent no event
  for a restricted record. No record that publishes an event can be
  restricted yet ([ADR 0037](0037-record-level-permissions.md)). The code
  is reserved in the delivery log, and the check and its test join the
  first such event.
- The SDK and the section 7 wording (with the solicitor), writes through a
  client, a per-field ceiling, and a console screen for the delivery log.

## Consequences

- A funder can connect a reporting tool or a ledger today: make a client,
  give it a secret, and read submissions or receive signed events.
- The platform gains two small things for `connect`: the `outside` mark in
  the route contract, and a client as a caller in the policy. Every other
  route is unchanged, and refuses a client.
- The tenant id inside a credential is visible to whoever holds it. It is
  an id, not a secret, and the holder already belongs to that tenant.
- Marking a route is a deliberate act with a review cost. The API a client
  sees will grow route by route, not all at once.
- A server operator has one more secret to set and rotate
  (`TPS_CONNECT_SECRET`), for the API and the worker.
- **The worker gains a way out to the internet.** Until now only the API
  could reach a public address. Webhooks are sent by the worker, so the
  Helm chart's network policy lets it reach public addresses on 443, and
  only while the connect secret is set. The same outbound client checks
  every address ([ADR 0010](0010-authentication-security-rules.md)), so
  metadata, private and loopback addresses stay refused in both layers.

## Dependency check

No new dependency. Signing, sealing and hashing use Node's own `crypto`.
