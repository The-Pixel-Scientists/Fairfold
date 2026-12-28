# ADR 0097: Changes made from a message

- **Status:** proposed
- **Date:** 2026-12-28
- **Deciders:** Aaron Gardner

## Context

Since [ADR 0096](0096-recorded-conversations-by-email.md) everything said
about a grant is on it. What came of it was not joined up. A grantee wrote for
a later report date, a member moved the date somewhere else, and nothing said
that one led to the other. An auditor asks for exactly that.

A grantee could already ask on a form in the portal, for one thing at a time.
In practice they ask by replying to an email, and one email asks for several.

Constraints:

- One message can ask for many kinds of change, each with its own fields and
  its own answer.
- Changes to the award and to the dates already need a second person
  ([ADR 0038](0038-workflow-and-approvals.md)). That stays.
- What each kind is called, and which are taken, differ between funders.

## Options considered

1. **Read the message and suggest the changes.** It would be wrong some of the
   time, on the record of who agreed to what.
2. **Link by hand afterwards**, from the change back to a message. It is one
   more job after the work is done, so it would be skipped.
3. **Start the change from the message.** The link is made by doing the work.

## Decision

Option 3 (migration 0492).

### Writing down what was asked

- Under each message from a grantee is **Make a change**. A member ticks each
  thing it asks for, each tick opens the few boxes that kind needs, and one
  save writes them all or none.
- There are five kinds: a later report date, more time, money between budget
  lines, a different award, and something else.
- Each becomes a request on the grant, as one made on the portal's form is,
  with the message it came from. The database takes only a message the grantee
  wrote about that grant.
- The portal's form still allows one waiting request of each kind. A message
  may hold several, so that rule leaves out what a member wrote down.
- A member can take out what was written down by mistake, until it is decided.
- **Grantees do not see what a member wrote down.** It is the member's reading
  of their email. They see the answer, and the change.

### Deciding

- Each is decided by itself, from the message or from the grant.
- Agreeing can **make the change there and then**, link a variation that is
  already on the grant, or only record the answer.
- A report's date and money between budget lines change at once, as they do
  when a member changes them on the grant. More time and a different award
  become a variation that somebody else approves.
- The request keeps the change it led to, and the change's reason names the
  day of the message.
- A reply is optional where the request came from a message, so one reply can
  answer all of them. A request made on the form still needs one.

### Money between budget lines

A budget is saved whole and its lines get new ids each time. A move therefore
names a line by its category, year and quarter. It changes the agreed amount,
or the planned one where none is agreed. It is refused if the line has gone or
has less left than would move.

### Names

An organisation can rename each kind, change the line that explains it, and
switch off those it does not take, in **Kinds of change**. What each kind does
is fixed. One that is switched off is offered to nobody, and requests already
made can still be decided.

## Consequences

- From a message you can see every change it led to, and from the grant you can
  open the message that asked.
- The record depends on a member starting from the message. A date moved on
  the grant itself has a reason and no message, unless somebody links it.
- Moving a report's date does not tell the grantee by itself. The reply does.
- An organisation cannot add a kind of its own that changes something. It can
  use "something else", under whatever name it likes.
- Rolling the migration back is refused while any request was written down from
  a message or is for a report's date, since both would be lost.
