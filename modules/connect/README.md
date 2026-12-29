# Integrations

Integrations connects Fairfold to the other systems a funder uses:
a ledger, a reporting tool, a registry or the funder's own scripts. Another
system never gets a person's password or a way round the rules. It gets a
client of its own, which an administrator makes, and which can do only what
that administrator allowed.

**Part of v1.0.**

## What is built

- **API clients.** A tenant administrator makes a client, chooses what it
  may read and what it may change from two short lists, and gives it a
  secret, shown once. The client exchanges its id and secret for a token
  that works for 15 minutes (OAuth client credentials), and uses that token.
- **Open route by route.** A client can call only the routes marked for
  clients in the API, and only where it holds the permission. A route
  that carries personal data refuses a client until its administrator
  allows that client personal data. Special category data, such as
  equality monitoring answers, is never available this way.
- **Changes, chosen one kind at a time.** A client can be allowed to change
  organisations and people, CRM records, CRM lists, results in Impact and
  events in Communications, each on its own. It can never award, reject,
  release, pay, approve, merge, delete a record or change who has access.
  Every change carries a key, so sending one again never makes a second
  record. The administrator who allowed the changes answers for them: the
  audit log names the client and that person, and the screen asks for a new
  approval once they have left
  ([ADR 0066](../../docs/adr/0066-changes-through-api-clients.md)). See
  [Change records through the API](docs/changing-records.md).
- **Signed webhooks.** A client can be sent events as they happen, such as
  an application being submitted or a decision being released. Each
  message carries ids only, is signed in the
  [Standard Webhooks](https://www.standardwebhooks.com/) form, and is
  retried for up to two days. A webhook that fails for three days is
  switched off, and the delivery log keeps 30 days of what was sent. See
  [Receive webhooks](docs/receiving-webhooks.md).
- **A TypeScript client for developers,** made from the API's own document: it
  knows every route a client may call, looks after tokens, retries, keys and
  lists in pages, and checks that a webhook is genuine and recent. It is in
  [`packages/sdk`](../../packages/sdk/README.md), and is not published to a
  registry yet.
- **The delivery log,** on a page for each webhook: every attempt with the
  receiver's status, why a message failed or was not sent, and a button
  to send one again.
- **Agent access through MCP.** A funder's own AI agents can read from
  Fairfold through an MCP (Model Context Protocol) server, while people
  stay in control
  ([ADR 0048](../../docs/adr/0048-agent-access-through-mcp.md)). It is
  off until an administrator switches it on, chooses the tools and
  registers each agent. A member then approves an agent for themselves,
  on a page of the console, and chooses which tools it may use. The agent
  acts for that member, sees no more than they can, and stops when they
  lose access. No tool changes a record. Each module offers
  its own: submissions, commitments and progress reports in Grants; people,
  organisations, lists, segments and timelines in CRM; checklists and
  visits in Due Diligence; forms and responses in Forms; reports in
  Reporting; frameworks, results and reported figures in Impact; boards,
  meetings, decisions and declared interests in Governance; mailings and
  stories in Communications; and organisations in the shared record. A
  tool of a module that is off does not exist for the funder.
- **Drafts from agents.** `connect_save_draft` saves a note, an email or a summary for the member the agent acts for.
  The draft waits for that member alone, under "Drafts from your agents"
  on the Integrations screen, where they read it, copy it, and mark it
  used or discard it. A draft changes no record and decides nothing: no
  tool can award, reject, release or pay.
- **Changes an agent proposes.** Six tools let an agent ask for a change to a
  record: an organisation's or a person's details, an entry on a timeline, a
  submission's owner or labels, and a monitoring visit. Nothing changes until
  a person who could make that change themselves has seen the old and new
  values side by side and said yes. It is then made in their name. If the
  record has changed since, it is refused. A change nobody decides on runs
  out after 14 days, or as many as the organisation chooses. No award,
  payment, score, approval or permission can be proposed
  ([ADR 0082](../../docs/adr/0082-changes-an-agent-proposes.md)).
- **Limits for each client and agent.** An administrator sets how many
  requests a minute each API client may make (120 to start, up to 300)
  and how many tool calls an hour each connection of an agent may make
  (200 to start, up to 2,000). Both sit under the limits every signed-in
  member has, so they only ever narrow.
- **One screen in the console,** under Integrations, for clients, secrets,
  webhooks and agent access, with each member's own agent connections.
- **Audit.** Every change to a client, a webhook or agent access is in the
  audit log. So is every change and every sensitive read a client makes, with the
  client named, and every tool call an agent makes, with the member and the
  connection named.

## What comes later

- Publishing the TypeScript client to a registry, and the licence permission
  for plugin authors ([ADR 0044](../../docs/adr/0044-plugin-api-v1.md)).
- More changes for agents to propose, and a host of its own for the server.
  No agent ever makes a decision: a person decides in Fairfold.

## Connecting an agent

An administrator opens Integrations, switches agent access on, switches on
the tools agents may use, and registers the agent with the return address
its maker gives. The agent is then given two things from that screen: the
server address, which is the funder's own, such as
`https://console.example.org/api/mcp/your-funder`, and its client ID. It
has no secret. When a member first uses the agent, it sends them to
Fairfold to sign in and approve it (OAuth 2.1 with PKCE). A connection
lasts up to 90 days, lapses after 30 days unused, and can be ended at any
time by the member or an administrator. The server speaks revision
2026-07-28 of MCP, and answers the handshake of the three revisions before
it (2025-03-26 to 2025-11-25), which most client libraries still open with.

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
- [ADR 0066](../../docs/adr/0066-changes-through-api-clients.md): changes
  through API clients.
- [ADR 0048](../../docs/adr/0048-agent-access-through-mcp.md): agent
  access through MCP.
- [ADR 0056](../../docs/adr/0056-agent-access-as-built.md): what the build
  of agent access decided.
- [ADR 0082](../../docs/adr/0082-changes-an-agent-proposes.md): changes an
  agent proposes and a person decides.

Like every Fairfold tool, Integrations works on its own or
alongside the others, on the shared platform: accounts and permissions, the
audit log, the shared record of organisations and people, and the data
warehouse. See the [project README](../../README.md) for the whole suite.

Code name: `connect`.
