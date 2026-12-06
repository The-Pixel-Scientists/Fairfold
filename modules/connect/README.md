# Fairfold Integrations

Fairfold Integrations connects Fairfold to the other systems a funder uses:
a ledger, a reporting tool, a registry or the funder's own scripts. Another
system never gets a person's password or a way round the rules. It gets a
client of its own, which an administrator makes, and which can do only what
that administrator allowed.

**In development, for launch in June 2027.** Not ready for real personal
data yet.

## What is built

- **API clients.** A tenant administrator makes a client, chooses what it
  may read from a short list of permissions, and gives it a secret, shown
  once. The client exchanges its id and secret for a token that works for
  15 minutes (OAuth client credentials), and reads with that token.
- **Read only, route by route.** A client can call only the reads marked
  for clients in the API, and only where it holds the permission. A route
  that carries personal data refuses a client until its administrator
  allows that client personal data. Special category data, such as
  equality monitoring answers, is never available this way. The first two
  routes are the list of submissions and one submission.
- **Signed webhooks.** A client can be sent events as they happen, such as
  an application being submitted or a decision being released. Each
  message carries ids only, is signed in the
  [Standard Webhooks](https://www.standardwebhooks.com/) form, and is
  retried for up to two days. A webhook that fails for three days is
  switched off, and the delivery log keeps 30 days of what was sent.
- **One screen in the console,** under Integrations, for clients, secrets
  and webhooks.
- **Audit.** Every change to a client or a webhook is in the audit log,
  and so is every sensitive read a client makes, with the client named.

## What comes later

- A screen for the delivery log. It is in the API today.
- Changes through a client, not only reads.
- A software development kit, and the licence permission for plugin
  authors ([ADR 0044](../../docs/adr/0044-plugin-api-v1.md)).
- An MCP (Model Context Protocol) server, so a funder's own AI agents can
  work with Fairfold while people stay in control
  ([ADR 0048](../../docs/adr/0048-agent-access-through-mcp.md)). Agent
  access will be off until an administrator switches it on. Each
  connection will act for a named person, with no more than their
  permissions. No agent ever makes a decision: agents can find, summarise,
  draft and propose, and a person decides in Fairfold.
- Tools to bring data in from the system a funder uses today.

## Switching it on

No tenant has Integrations until a tenant admin or the operator switches
it on ([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)), as
[Modules](../../docs/admin/modules.md) describes. While it is off, its
screens are hidden, its routes answer 404, no token is given out and no
webhook is sent. Its data stays, and returns when it is switched back on.

## For whoever runs the server

Webhook signing secrets are sealed with a key derived from
`TPS_CONNECT_SECRET` (or `TPS_CONNECT_SECRET_FILE`), which the API and the
worker both need. It is versioned like the other secrets, so it can be
rotated. Without it, clients and webhooks can still be managed, and making
a signing secret is refused in plain words.

## Decisions

- [ADR 0034](../../docs/adr/0034-event-outbox.md): the event outbox that
  webhooks are sent from.
- [ADR 0044](../../docs/adr/0044-plugin-api-v1.md): API clients, webhooks
  and the licence terms for plugins.
- [ADR 0055](../../docs/adr/0055-integrations-as-built.md): what the build
  decided where those two leave room.
- [ADR 0048](../../docs/adr/0048-agent-access-through-mcp.md): agent
  access through MCP.

Like every Fairfold tool, Fairfold Integrations works on its own or
alongside the others, on the shared platform: accounts and permissions, the
audit log, the shared record of organisations and people, and the data
warehouse. See the [project README](../../README.md) for the whole suite.

Code name: `connect`.
