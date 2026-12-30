# ADR 0082: Changes an agent proposes and a person decides

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

[ADR 0048](0048-agent-access-through-mcp.md) allows an agent two kinds of
writing: a draft, and "a proposed change". Drafts are built. A draft helps
with a letter, and not with a record: an agent that notices an old web
address can only tell someone, who then finds the record and types it in.

This record says how an agent proposes a change to a record, who decides on
it, and which changes may be proposed at all. Every control in 0048 stands.

## Options considered

1. **A copy of each edit form for agents.** Each module writes a second way
   to save the same change. The two drift apart, and the second one is where
   a check gets missed.
2. **Let the agent call the change route, and hold the write until a person
   confirms.** One path. But the request would run half of itself as the
   agent, and what a person sees would be whatever was sent.
3. **Store what the agent asked for as words, show it beside the record as it
   stands, and make it later by calling the record's own route as the person
   who said yes.**

## Decision

Option 3.

### What may be proposed

- A change route may carry a `proposes` mark in its contract: the tool's
  name, its title, which fields an agent may send, and the label a person
  sees for each. No mark, no tool.
- The route rules refuse to build with a mark on the wrong route. It must be
  a console `POST`, `PUT` or `PATCH`, need no step-up, and not be a route
  that opens a restricted record.
- Its permission must be on a short list, `proposablePermissions`, kept in
  `packages/domain/src/api/access-rules.ts`: organisation and person
  records, the CRM timeline, triage of submissions, and monitoring visits.
  **It is a list of what is allowed.** A list of what is not would have
  missed one: asking for a payment does not count as a decision under 0044.
- Seven modules can never offer one, whatever the permission: `platform`,
  `privacy`, `finance`, `connect`, `people`, `cases` and `assist`.
- So nothing on 0048's forbidden list can be proposed: no award, rejection,
  release, payment, score, approval, role, erasure or emergency access.
- The first six tools:

| Tool                                 | What it asks for                          | Carries       |
| ------------------------------------ | ----------------------------------------- | ------------- |
| `party_propose_organisation_details` | A change to an organisation's details     | Personal data |
| `party_propose_person_details`       | A change to a person's details            | Personal data |
| `crm_propose_interaction`            | A new entry on a timeline                 | Personal data |
| `grants_propose_submission_owner`    | A different owner for a submission        | Personal data |
| `grants_propose_submission_labels`   | Labels added to or taken off a submission | Internal      |
| `assure_propose_visit`               | A change to a monitoring visit            | Personal data |

### What happens when an agent proposes

- The tool goes through every check a reading tool does: agent access on,
  the module on, the tool switched on by an administrator, granted by the
  member, within the connection's ceiling and its limit of calls.
- The record is read as the member, so an agent cannot propose a change to
  something its member could not open. The member must hold the change's own
  permission too, and `connect.proposals.decide`, so that nothing is ever
  asked in the name of someone who could not see it or take it back.
- What is stored is the change, the same parts of the record as they were,
  and the agent's reason. The record is not touched.
- The agent is told that the change waits, and until when. It is never told
  what became of it, or what a person wrote about it.
- A change asked for again while it waits is answered with the one that waits,
  whichever connection asked first, so nobody reads it twice. If the record
  has moved on since, it is a new change.
- A connection may have at most 100 changes waiting.
- Refusals tell the agent a little. "Nothing would change" tells it what the
  record holds, which its member could already read. "A person has to put the
  rest of the record right first" says a field elsewhere is not valid, and
  not which.

### Who decides

- **A person who could make the change themselves.** They need the change's
  own permission, and `connect.proposals.decide`, a new permission given to
  administrators, programme managers and due diligence officers.
- They see each part as it was and as it would become, the agent's reason as
  plain text, and the agent and member it came from. Nothing in the agent's
  words is a link, markup or a command.
- Making it calls the record's own route, inside the same transaction, as
  the person who decided. Every check on that route runs again. The record's
  history and the audit log show their name, because they made the change.
- **If the record has moved on, it is refused.** The page then shows how the
  record stands now beside what the agent saw. It cannot be forced through.
- An organisation can ask for a second person: then the member whose agent
  proposed a change cannot make it. The database holds that rule as well.
- The member an agent acts for can see and withdraw what it proposed, even
  after losing the change's own permission.
- While a change is being made, its record is held. An edit a colleague is
  saving goes in first, and the change is then checked against it.
- A proposal can still be read, declined and withdrawn while the tool its
  record is in is switched off. Its values stay hidden until it is back on.
- There is no "make all". Each one is read and decided by itself.

### How long

- A change waits 14 days, and then runs out. An organisation can choose from
  1 to 90. Nothing happens to the record when it runs out.
- A settled change is kept for 365 days, or from 30 to 2,555 if the
  organisation chooses, and then deleted. One about somebody under a legal
  hold stays until it is lifted (ADR 0070). The audit log keeps its own record
  of who proposed, who read the values, who decided or that it ran out, and
  what kind of change it was, without the words. Each event names the person
  or organisation it is about.

### People's rights

- A proposal belongs to the person or organisation it is about. It is in
  their file for a subject access request.
- Erasing them empties the words and closes any that wait. Merging two
  records moves their proposals to the one that stays.

### Reporting

- The warehouse gets one table, `agent_proposal`: the kind of change, what
  became of it, and when. Not the record, the words or the people.

## Consequences

- An agent can now cause work: a careless one fills a list that people have
  to read. The limits, the expiry and the figures for each agent, with how
  much of what it proposed was made, are there so an administrator can see
  that and switch a tool off.
- A person can say yes without reading. The page puts the old and new values
  first and warns that an agent can be wrong or repeat what a letter told
  it. It cannot make anyone read.
- An applicant can write text meant to steer an agent. The most it can do is
  put a request in front of a person, from a list of six kinds.
- `context.agent` gains a second route it may reach: the one its tool
  proposes to, which stores the proposal and does not run the change.
- Adding a seventh tool means marking a contract, writing how to read the
  record, and, for a new kind of permission, changing the short list, which
  is reviewed line by line.

## Dependency check

No dependency is added.
