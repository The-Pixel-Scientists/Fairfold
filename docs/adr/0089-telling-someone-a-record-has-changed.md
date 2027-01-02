# ADR 0089: Telling someone a record has changed

- **Status:** proposed
- **Date:** 2026-12-25
- **Deciders:** Aaron Gardner

## Context

Two people can have one record open. The first saves, then the second. The
second save wrote over the first, both screens said "saved", and the first
person's words were gone. The record's history named the field that changed and
not what it said, because the audit log never copies personal or free text. A
test of the live demo on 24 December 2026 found it on a fund and a volunteer.

Some screens already guarded against it, each in its own way: an application's
answers, the question bank, a payment's reference.

## Options considered

1. **Last save wins.** What we had. It is rare, and it loses work silently.
2. **Lock a record while someone edits it.** People close laptops. Somebody has
   to be able to break a lock, and everyone else waits.
3. **Merge the two saves field by field.** It joins two sentences nobody wrote
   together, and the person who saved never sees the result.
4. **Refuse the second save once, and say so.** The person keeps what they
   typed, can look at what is there, and decides.

## Decision

Option 4, in one place for every tool.

- A route that changes one record sets `refusesStale: true` in its contract. It
  must be a console or portal `PUT` or `PATCH`, or a `POST` that approves the
  record (below).
- The request says when the copy being changed was last changed, in the
  `Opened-At` header. That is the `updatedAt` the record was read with.
- The API locks the row and compares. If the times differ, it answers 409 with
  the type `/problems/record-changed`, and the handler never runs. This comes
  after the permission and scope checks, so the answer tells nobody anything
  they could not already read.
- The form shows the reason and keeps what was typed. Saving again leaves the
  header out and goes through, so nobody is ever stuck.
- With no header the last save wins, as before. API clients and older callers
  carry on working, and a client can send the header if it wants the check.

A route of this kind that does not name its record, or a record named on any
other route, stops the API from starting.

## Consequences

- The check is on the whole row. If a colleague changed another part of the
  record, the person is told too, and saves again. We prefer one press too many
  to a lost paragraph.
- Someone with the same record open in two windows is told about their own save.
- Changes to rows of their own, such as a bid's questions or the people on a
  case, do not count as a change to the record.
- There is no comparison of the two versions on the screen. The words tell the
  person to open the record in another tab.
- The four older guards stay as they are.
- From v1.2.3 every `PUT` and `PATCH` in the console and the portal is checked.
  The few that need no check, because they only add, are answered once or carry
  a guard of their own, are named with the reason in
  `apps/api/src/stale-saves.test.ts`. A new one that is neither fails that test.
- A record saved a part at a time is checked a part at a time, so a colleague's
  change to one part does not refuse a save of another.
- A page that saves itself stops once a save is refused, until the person asks.

## A save whose answer was lost

A save can go in and its answer never arrive, as on a phone with a poor signal.
The person presses save again, and was told that somebody else had changed the
record. The change was their own (#1225).

So each save with `Opened-At` also carries a new id, in `Save-Id`. The API keeps
it for a day, with the time the save went in, as it keeps an idempotency key
(ADR 0028). When no answer comes, the next save from the same copy names it in
`Unanswered-Saves`. If the times differ, but the record was last changed by one
of those saves, nobody else has changed it, and the save goes through.

The id must be the same person's, on the same route, and its time must be when
the record last changed. So a change by anybody else, before or after, is still
refused. So is the person's own save from another window.

## Approving a record

Approving a policy's draft or a meeting's minutes, or signing off an impact
assessment, puts a person's name to words. If a colleague changes the words
while the page is open, the person would approve something they never read. So
these three `POST` routes set `refusesStale` too.

Pressing again is not enough here, because the point is to read the words. The
page closes the form, shows what is there now and says that nothing was
approved. A `POST` that creates a record can't set it.

## A tool's settings

A tool's settings are one record that holds unrelated things: letters, lists of
words, days to wait. Its pages send all of it back whichever part was changed,
so option 4 alone would tell someone who changed a letter that a colleague had
added a stage, and their second save would then remove the stage.

So for settings only, the page answers the refusal itself. It reads them again
and makes this person's changes to what is there now. A list is joined a line
at a time, where its lines have keys. One line, or one text, is never joined
from two people's. Where both changed the same one, the person is told as
above, and a second save replaces that and nothing else.
