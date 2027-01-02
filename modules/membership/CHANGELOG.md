# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- A decision on a member's development record is refused if the record or its
  decision has changed since the page was opened.
- A member's history shows an entry they removed from their development record.
- Merging two members who both had a place at the same event to come leaves one
  place, with whichever was paid for.
- Recording who came to an event is refused once if a colleague has recorded it
  since the page was opened.

## v1.2.3

### Fixed

- Prices, targets and event dates keep what they were before a change.
- A development record sent back shows the reviewer their question and what
  changed since.
- Leaving shows money paid ahead and places booked, and the money then waits in a
  list for staff.
- Everybody with a place is emailed when a coming event's day, time or place
  changes.
- Two members can be merged when the one merged away has booked an event.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: charges, events, directory entries, and a member's
  plan, goals and activities.
- A member's history leaves out their development for somebody who may not read
  it.
- The tabs leave out the pages somebody may not read.

## v1.2.0

- An import takes a CSV saved by Excel on Windows, with its accents, and a cell
  wrapped over two lines no longer stops the file.
- A members' event in a calendar link keeps its time in summer.

## Up to v1.1.2

- The first version of Membership (migrations 0448 to 0452,
  [ADR 0078](../../docs/adr/0078-membership.md)): people and organisations as
  members, in grades and at prices the organisation sets, with applications on
  the portal, renewals, reminders, lapsing and leaving.
- Subscriptions and other amounts, with part payments, refunds, corrections and
  write-offs that keep their history.
- Members' events, with places, a price for each grade and attendance.
- Professional development: plans, goals, activities, evidence and reviews of a
  sample.
- A directory each member chooses to be in, on the portal for members or for
  anyone.
- A person's or an organisation's membership on its CRM page, for staff who may
  see members.
- Nine warehouse tables, at model version 26.
- A certificate of membership as a PDF (migration 0477).
