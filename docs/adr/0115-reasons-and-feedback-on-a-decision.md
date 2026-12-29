# ADR 0115: Reasons and feedback on a decision

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

A decision said accepted, waitlisted or declined, and never why. A funder could
not answer the question its trustees ask after every round: why did we turn
these down? An applicant who asked for feedback got it by email, outside the
record, or not at all.

Constraints:

- An applicant sees nothing of a decision until it is released
  ([architecture](../ARCHITECTURE.md), rule 8).
- What counts as a reason differs between funders, so the list is theirs.
- A person decides, and a person writes. Nothing here is worked out by the
  software.

## Options considered

1. **One reason, shown to the applicant.** Staff would choose the kind one, and
   the figures would say nothing useful.
2. **Free text alone.** Easy to write and impossible to count.
3. **Reasons from a list for staff, and separate feedback for the applicant.**

## Decision

Option 3 (migration 0530).

### Reasons

- A decision to decline or waitlist can give up to ten reasons. An award gives
  none.
- They come from the organisation's own list, in **Reasons for decisions**. It
  starts with nine, and can be renamed, reordered, added to and switched off.
- A decision keeps a reason's key, not its name. A new name shows wherever the
  reason was given.
- A reason that any decision gives cannot be taken off the list, only switched
  off. A decision that already gives it keeps it.
- Reasons are for staff. The portal never sends them. A copy of the applicant's
  data has them once the decision is released.

### Feedback

- Any decision can have up to 3,000 characters of feedback, an award included.
- The applicant reads it with their outcome in the portal, from release and
  never before. The email does not carry it. A line after the funder's own
  words says that there is some and to sign in.
- Several decisions recorded at once can share one. Left blank, it changes none
  that is already written.
- Feedback is written for an outcome. When the outcome changes it is removed,
  unless it is sent again with the new one.
- Whoever releases can read all of it first. Anyone who can read the application
  can read it after, as can an agent connected with the same rights.

### Correcting feedback that has been released

- Somebody who may release decisions can correct it, write it for the first time
  or take it away, after confirming it is them and saying why (migration 0587).
- What it said before is kept, with who changed it, when and why. The database
  takes those words itself and refuses a change with no such record.
- The applicant reads the new words at once, with when they changed, or that the
  feedback was taken back. They are not told what it said before, and not
  emailed.
- The outcome, the amount and the reasons stay as they were released.

### Both

- Withdrawing an application takes both out of a decision that was never
  released. Nobody could read or change them after that.
- Neither is required. The figures say how many decisions give no reason.
- A decision saved from a copy that someone else has changed since is refused
  once, so nobody's words are replaced unseen ([ADR 0089](0089-telling-someone-a-record-has-changed.md)).
- The same goes for several recorded at once, naming whose has changed, and for
  a release: one is refused when a decision has changed since the person read it.
- Both can change until the decision is released. After that the reasons cannot,
  and the feedback only by a correction. The database refuses anything else.
- Changing them does not touch the outcome or the amount, so an award that is
  waiting for approval stays where it was.
- The audit log says which reasons changed, by the names they had that day, and
  that the feedback did. It never holds the feedback's words.

### Personal data

- Feedback is about the applicant. It is in a subject access export with the
  released decision, and is taken away when the applicant is erased. What it said
  before a correction, and why it was corrected, go the same way.
- The reasons are in the export too, by name (migration 0533). "For staff" is what the portal shows. It
  does not take away a person's right to ask.

## Consequences

- A funder can see how often each reason is given, by programme and by round.
- Staff can write feedback that contradicts the reasons. The screen shows both
  together, and does not check one against the other.
- Decisions recorded before this have no reasons, and released ones never will.
- Rolling the migration back is refused while any decision has reasons or
  feedback, since both would be lost.
