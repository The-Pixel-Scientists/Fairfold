# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- The audit log says which agent made a call, the tool it used and the records
  it read, for calls made before this release too.
- Connecting an agent offers only the tools your own role can use.

## v1.2.3

### Fixed

- A page left open while a colleague saved the same record is told so before its
  own save goes through: API clients, webhooks and agent access.

## v1.2.2

### Fixed

- A change an agent proposed can be proposed again after its record has moved on.

## v1.2.0

### Fixed

- An AI agent built on the standard MCP library can find where to sign in, and
  one built on an older version of it can connect.
- A refused access token says so to the program that sent it.

## Up to v1.1.2

### Added

- API clients that a tenant administrator makes, with a secret shown once
  and a short list of permissions to choose from.
- A token route (OAuth client credentials) that gives a client a token for
  15 minutes, and read access with it to the routes marked for clients:
  the list of submissions and one submission.
- Signed webhooks for an application being submitted and a decision being
  released, with retries, a delivery log kept for 30 days and re-sending.
- An Integrations screen in the console for clients, secrets and webhooks.
- A page for each webhook's delivery log, with re-sending.
- Agent access through MCP: an administrator switches it on, chooses the
  tools and registers each agent; a member approves an agent for
  themselves and chooses what it may use. The first two tools are the list
  of submissions and one submission. Each funder has its own server
  address.
- A member's own agent connections on the Integrations screen, which they
  can end at any time.
- Read tools from every wave 1 and wave 2 module, and the shared record's
  organisations (#129).
- A drafting tool: an agent saves a note, an email or a summary that waits
  for its member, who uses it or discards it (#127).
- A limit for each API client, in requests a minute, and for each agent's
  connections, in tool calls an hour, set by an administrator (#128).
- Six tools that let an agent ask for a change to a record, a page where a
  person sees the old and new values and makes it or declines it, a list with
  figures for the last 12 months, and settings for how long a change waits
  and whether a second person must decide (#376).
- The `agent_proposal` table in the warehouse, at contract version 1.

### Security

- Every table is isolated by tenant in the database.
- Making or changing a client, a secret or a webhook asks you to confirm
  it is you, and is audited.
- A client can only read, only the routes marked for clients, and never
  special category data. Personal data needs the administrator's say-so
  for that client.
- Secrets and tokens are stored as hashes. Signing secrets are sealed, and
  the API cannot read them back.
- A sensitive read by a client is audited with the client named.
- A webhook is sent only to a public internet address over HTTPS, and a
  redirect is never followed.
- An agent acts for the member who approved it, with no more than that
  member's permissions and reach at the moment of each call, and only
  through the tools the administrator and the member both allowed. No tool
  changes a record: one that asks for a change waits for a person, who makes
  it with their own permission. Personal data needs the administrator's say-so for the tool
  and the member's for the connection, and special category data never
  leaves.
- An agent's tokens are short-lived and stored as hashes. A code or a
  refresh token used twice ends the connection, and so does the member
  losing their access. Every tool call is audited with the member and the
  connection named.
