# ADR 0087: Bids a charity writes, and who signs them off

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

Bid Manager (`finder`, issue #366) is for a charity that applies for grants.
It holds the funders a charity might ask, what they have open, whether each is
worth bidding for, the bids themselves, and what came of them.

Everything else in Fairfold that handles an application is on the funder's
side. This is the other side, in the charity's own workspace, and most of the
funders in it do not use Fairfold.

Constraints:

- [ADR 0017](0017-bespoke-crm-party-core.md): people and organisations live
  once, in the shared record.
- [ADR 0038](0038-workflow-and-approvals.md): there is one approval engine, and
  nobody decides their own request.
- [ADR 0084](0084-organisation-profiles-and-sharing.md) and
  [ADR 0086](0086-open-grants-data-and-places.md): the charity's profile and
  the open grants data are there to be read, through their contracts.
- Every organisation words its own stages, reasons and lists.

## Decision

### A funder is a prospect

A funder has its own row here, with its name, and is not an organisation in the
shared record. A charity follows dozens it will never speak to, and adding each
to the shared record would fill CRM, search and due diligence with them. A
person at a funder is a person, so a contact is a link to the shared record,
and their name and address are kept only there. Erasing them takes the contact
away; merging two people moves it.

A funder can be matched to the same one on the Funding Map, which is where its
published grants are.

A funder the charity does know can be linked to its organisation in the shared
record, where somebody chooses it. Each then leads to the other in Bid Manager
and in CRM. Nothing is matched by name, and nothing is added to the shared
record. Merging two organisations moves the link.

### A stage has a name and a meaning

An organisation names its own stages. Each has one of five meanings that
Fairfold acts on: being prepared, with the funder, won, not successful, or not
sent. A bid carries the meaning of its stage, and a foreign key on both keeps
the two in step. The meaning of a stage cannot change while bids are in it.

### A bid stops changing once it is sent

While a bid is being prepared, its amount, funder, questions, answers and
budget can change. Once it is sent they cannot, because what is on the screen
must be what the funder has. Its dates, files, notes, tasks, reports and
result carry on. A bid put back to an earlier stage opens again.

### Signing off

- A setting says which bids need it: every one, those over an amount, or none.
  Any bid can be put forward even when the rule does not ask for it.
- It is a workflow of the platform's approval engine, so each organisation can
  ask for more than one approver.
- Putting a bid forward keeps a copy of whom it asks and for how much, its
  questions and answers and its budget. If any of it changes afterwards the sign-off no
  longer counts, and the bid says it needs doing again. A bid that was dropped
  before it was sent needs its sign-off as any other does when it comes back.
- The person who writes bids cannot change the rule, and whoever keeps the
  rule does not sign bids off by virtue of that. Signing off is a role of its
  own, given to a member by name.
- A bid that needs signing off cannot be sent without it. The server refuses,
  whatever the page shows.

### A fit check adds up and does not decide

An organisation writes its own questions, says how much each counts, and which
must be a yes. The answers become a score out of 100, a partly counting half and
an unsure left out. A no to a question that must be a yes says the fund is ruled
out. What to do about it, whether to bid, wait or leave it, is a person's to
say, and they may bid anyway. Each check is kept with its questions as they
read that day.

### Kept answers have versions

Changing a kept answer adds a version. A bid's answer remembers the version it
started from, and says when there is a newer one. It never changes by itself.

### Figures

- A bid counts as sent in the financial year it was sent, and as won or not in
  the year the funder answered. A win rate is wins out of wins and losses, so
  a bid still waiting counts for neither.
- Money is added up only in the workspace's own currency. Bids in others are
  counted, and the page says they are left out of the money. Nothing is
  converted, since a rate would be a guess about another day.

### What it takes from other tools

- **Suggestions** come from the Funding Map: funders whose published grants
  used the organisation's words, in its places. With the Funding Map off, the
  page says so.
- **Text to start an answer from** comes from kept answers and from the
  Organisation Profile. It is copied when somebody chooses it.
- The data warehouse gets funds, bids and reports with their amounts and dates.
  It does not get what a bid says, or who looks after it.

### Personal data

Nothing here is meant to be about a person the charity helps. The words of
bids, answers, notes and feedback are the organisation's own, and the page
beside each box asks for names to be left out. They are classed as internal
and kept as long as the workspace is.

## Consequences

- A funder that is also an organisation in CRM is in both places, with its
  name kept twice. The link leads from one to the other and copies nothing.
- An organisation with one member cannot sign off its own bids, so it sets the
  rule to none.
- An administrator who should also sign off needs the second role. That is
  deliberate, and the settings page says so.
- A bid to a funder who uses Fairfold is not sent through Fairfold. The two
  records are separate, and joining them is a later decision.
- Dates are shown on Home and on the tool's own first page. A bid's owner is
  also emailed before its deadline and its reports, on the days the settings
  give; where they no longer work on bids, whoever runs the settings is.
