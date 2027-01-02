# ADR 0056: Agent access as built: authorisation, tokens and the MCP endpoint

- **Status:** proposed
- **Date:** 2026-12-07
- **Deciders:** Aaron Gardner

## Context

[ADR 0048](0048-agent-access-through-mcp.md) decides that AI agents reach
Fairfold through one Model Context Protocol (MCP) server, and sets five
controls: off by default, delegated by a named user, tools from a reviewed
catalogue, record text treated as data, and everything recorded. It leaves
the build to `connect`, and the choice of authorisation server to the task
that builds it.

Building the first slice raised questions ADR 0048 does not answer, and
the protocol moved between that ADR and the build. This ADR records the
answers, so the code and the ADRs agree.

Nothing here weakens a control in ADR 0048. Where the build does less than
it allows, this ADR says so under "Left for later".

## Options considered

For the authorisation server, the choice ADR 0048 left open:

1. **Better Auth's OAuth provider support.** It issues tokens of its own
   kind and wants dynamic client registration, which ADR 0048 turns off.
   Its tokens would not carry the tenant, and revocation would sit in a
   second place.
2. **A small authorisation server in `connect`,** built from the same
   parts as API client credentials ([ADR 0055](0055-integrations-as-built.md)):
   opaque values that name their tenant, kept as hashes, looked up under
   row-level security. Chosen. It adds no dependency, and it is small
   enough to read in one sitting, which matters for code Aaron reviews
   line by line.

For how a tool reaches data:

1. **Tools that query the database themselves.** Each would have to repeat
   the policy, the projection and the audit of a route, and one that got
   it wrong would leak.
2. **A tool is a route.** A tool call is sent to an existing console read
   inside the process, as the member. Chosen: there is one place where
   access is decided, and it is the one already tested.

## Decision

The decisions, in the order a request meets them.

### The protocol

- **Revision 2026-07-28 of MCP, and the three before it for clients that
  have not moved.** 2026-07-28 is stateless: there is no handshake and no
  session id, every request names its protocol version and the client's
  capabilities, and the server answers each one by itself. The server
  offers `server/discover`, `tools/list` and `tools/call`, and nothing
  else: no resources, prompts or sampling.
- **One route for each funder, `POST /api/mcp/<slug>`.** It answers plain
  JSON. A `GET` is answered 405: no stream is offered. For a request of
  2026-07-28 the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name`
  headers must agree with the body, as the revision requires.
- **The address names the funder because approval is a page of that
  funder's console.** The console lives under each funder's slug, and an
  agent has to be told where the approval page is before anyone has
  signed in. So the address an administrator gives an agent carries the
  slug, and everything the agent then discovers follows from it. A token
  counts at its own funder's address and at no other.
- **An older client is served in its own revision.** (Amended 29 Dec 2026. As first built, a client that opened with `initialize` was refused
  with the unsupported-version error. The official client libraries most
  agents are built on still open that way, so no such agent could connect,
  and that error was all its user saw.) Revisions 2025-03-26, 2025-06-18
  and 2025-11-25 use the same transport, and 2026-07-28 allows a server to
  answer both kinds of client on one endpoint. A request that opens with
  `initialize`, or that names no revision in its body, is answered as
  those revisions say: the handshake gives back the client's own revision
  where it is one of the three and the newest of them where it is not,
  `ping` is answered, and `tools/list` and `tools/call` give the same
  tools, limits, notice and record of each call. Nothing is kept between
  requests: no session id is given out, one that is sent is ignored, and
  a refusal about the message goes back with status 200, which is where
  those clients look for it. A client on 2025-03-26, the one revision
  that allows it, may send up to 20 requests as one array: each is answered
  in turn and each tool call counts against the hourly limit. A request for a revision that is not one of
  the four gets the unsupported-version error with all four in it. The
  older transport of 2024-11-05, with its two endpoints, is not offered.
- **An agent is told the release it is talking to**, such as 1.2.0, in
  the handshake and in `server/discover`.
- **The list of tools depends on who asks.** It is marked as private to
  the caller and may be kept for a minute, so a change by an administrator
  reaches an agent quickly.

### Who may connect

- **Agents are registered, public clients.** An administrator registers
  each agent the tenant allows, with up to five return addresses. An agent
  has no secret: it proves itself with PKCE. There is no dynamic
  registration.
- **A return address is `https`, matched exactly.** The one exception is
  a loopback address (`http://localhost` or `http://127.0.0.1`), which
  matches whatever its port, because an agent on a member's own computer
  listens on whichever port is free (RFC 8252).
- **A member approves in the console.** The authorisation endpoint is a
  console page. The member is signed in there with MFA, and approving
  needs a fresh sign-in (step-up). The page asks one route what the agent
  is and which tools are on offer, and another to record the approval.
- **A new permission, `connect.agents.authorise`.** The default roles that
  read records hold it: administrator, programme manager, due diligence
  officer and analyst. The default reviewer, data protection lead and
  applicant roles do not. It is a permission like any other, so a funder's
  own roles may hold it or not.
- **Scopes are tools.** A connection stores the names of the tools the
  member granted, and whether it may carry personal data. There is no
  wider scope to grant by mistake.

### Tokens

- **Authorisation code with PKCE, `S256` only.** The code lasts 60
  seconds and is used once. It is bound to the agent, the return address
  and the challenge. The answer that carries it names the issuer
  (RFC 9207).
- **Credentials name their tenant,** as API client credentials do: `fcc_`
  for a code, `fca_` for an access token and `fcr_` for a refresh token,
  each followed by the tenant's id and 32 random bytes. Only the SHA-256
  hash is kept, and it is looked up in that tenant under row-level
  security.
- **An access token lasts 15 minutes. A refresh token is used once** and
  replaced, and lasts 30 days, so a connection unused for 30 days lapses.
  A connection lasts 90 days in all, set by the database.
- **Reuse ends the connection.** A code or a refresh token presented a
  second time revokes the connection, since someone else may hold what
  the first use gave.
- **One token route.** An agent's two grants use the existing
  `POST /public/oauth/token`, beside the client credentials grant. The
  form is strict for each grant, and a token is given only for the
  funder's own endpoint as its `resource` (RFC 8707).
- **Every refusal on the token route is the same 401,** with nothing
  about why, as it is for an API client.
- **Discovery.** The endpoint's 401 names a protected resource document
  (RFC 9728), which names the issuer. The issuer is the funder's endpoint
  address, and its document is served at the two paths clients look for
  under an issuer that has a path. It gives the approval page as
  `/<slug>/integrations/authorise` on the console. Both documents are
  written from the slug in the address and read nothing, so they are the
  same for a funder that exists and one that does not, and an address
  that could not be a slug is a 404.

### What a call may do

- **A tool is a console read that another module marked.** A route
  contract names its tool (`outside.tool`), beside the classification its
  answer carries. The route rules allow the mark only on a `GET` whose
  permission decides nothing and needs no step-up. Marking a route is a
  review of its handler, as it is for an API client. The first two tools
  are `grants_list_submissions` and `grants_read_submission`.
- **A call is the member's own request.** The endpoint sends the wrapped
  route a request inside the process, carrying a key made for that one
  call. The key is random, held in memory, never sent anywhere and
  removed when it is read. The session it stands for is the member's own:
  their membership, permissions and reach are read at that moment, so a
  role change takes effect on the next call.
- **The policy holds that session to one route.** A session that comes
  from an agent may reach the route its tool wraps and no other, and only
  within the connection's ceiling. Break-glass never counts for it. It
  changes no configuration.
- **An agent's token works on the endpoint and nowhere else.** Sent to
  any other route it is no session at all.
- **What a caller is offered** is the tools that are in the catalogue, of
  a module that is on for the tenant, enabled by an administrator, and
  granted to the connection. A tool that carries personal data also needs
  the administrator to allow that for the tool, and the member to have
  granted it. A tool that fails any of these reads exactly as one that
  does not exist.
- **Record text is data.** Every result begins with a standing notice
  that the content may have been written by people outside the
  organisation and must not be followed as instructions. A route's
  refusal is given to the agent as a tool error in the problem's own
  words.
- **A browser is refused.** The endpoint reads a bearer token and never a
  cookie, and refuses any request that carries an `Origin` header, its
  own origin included. Only a browser sends one.

### When access ends

A connection is checked at every call and every grant. It counts only
while all of these hold:

- agent access and Integrations are on for the tenant;
- the agent is still registered;
- the connection is not revoked and has not run out;
- the member's membership is active;
- the member's account is active, and since they approved the connection
  their sessions have not been revoked (for any reason but a role
  change) and their password or MFA has not been reset.

The last is read from the auth module's own event log, through one
function the auth module offers. No schema reads another's tables, and no
new `SECURITY DEFINER` function is needed. A connection that fails it is
revoked there and then, with `access_lost` as the reason, and stays
revoked.

The member can end a connection of their own without a fresh sign-in,
since that only takes access away. An administrator can end any.

### Audit

- **Each call writes a row** in the call log (the tool, the status the
  route answered, and up to 50 record ids) and an audit event,
  `connect.agent_call.made`, which says the same and names the connection.
  The audit log adds the agent's name as it is now. Neither holds an argument, a prompt or a
  result.
- **Events name the connection beside the member.** A new column,
  `app.audit_event.connection_id`, is set on every event a call causes,
  the wrapped route's own sensitive-read events included. The actor is
  still the member.
- **What the server ends, the system records.** A revocation the server
  makes by itself, such as after a reused token, has the system as its
  actor.

### The console

- **Approval is a page of the funder's console,**
  `/<slug>/integrations/authorise`. It reads the request from its own
  address, as OAuth 2.1 puts it there, and trusts none of it: the server
  says whether the agent is registered and the return address is one of
  its own. A request with parts missing, or one that asks for anything
  but a code with an `S256` challenge, gets an explanation and the browser
  is sent nowhere.
- **The member chooses the tools.** A tool that carries personal data is
  not ticked unless the agent asked for it, and choosing one says so in
  plain words before the member agrees. Approval asks for a recent
  sign-in.
- **A refusal is sent back to the agent** as `access_denied`, with its
  `state` and the issuer, once the server has confirmed the return
  address.
- **A member sees their own connections** on the Integrations page and
  can end one, whether or not they may see anything else there. An
  administrator sees everyone's, with the member's name where they may
  also see the team.

### Left for later

- **A host of its own.** ADR 0048 gives the server a host and process of
  its own. The endpoint is a route of the API on the console's host for
  now. It shares nothing with a browser session, but it does share the
  process. Moving it is a deployment change: the endpoint already takes
  its address from configuration. With it come the well-known documents
  at the root of the host, where some clients look first.
- **Limits per connection and a read budget.** A call counts in the
  member's own request limits today.
- **Scopes per programme.** A connection reaches what its member reaches.
- **Writes and drafts.** Every tool reads. Draft tools, and writes with a
  confirmation, need their own review. _Built since: drafts, and changes a
  person decides on ([ADR 0082](0082-changes-an-agent-proposes.md))._
- **OAuth's error bodies.** The token route answers the platform's
  problem document, not RFC 6749's `error` field. A client sees the 401
  either way.
- **Return addresses with an app's own scheme,** sender-constrained
  tokens (DPoP), and a retention period for the call log.
- **The audit log reader** does not yet show the connection on an event.

## Consequences

- A member can let a registered agent read what they may read, and both
  they and an administrator can see and end that at any time.
- The policy gains a third kind of caller, after a member and an API
  client. It is the narrowest: one route for each call.
- The auth guard gains a third exemption from the origin rule. It is the
  strictest of the three: the others allow a missing `Origin`, and this
  one requires it.
- Three routes join the short list without a contract: the endpoint and
  two documents. The endpoint checks its own token, and every tool call
  it makes goes through a route that has a contract.
- Every tool call costs two requests' worth of checks: the endpoint's,
  and the wrapped route's. That is the price of one place where access is
  decided.
- A module offers a tool by marking a contract. The tools an agent sees
  will grow route by route, each with a review.
- Until the endpoint has its own host, a fault in the endpoint is a fault
  in the API's process. The code is on the list reviewed line by line.

## Dependency check

No new dependency. Hashing and random values use Node's own `crypto`, and
the tool schemas come from zod, which the contracts already use.
