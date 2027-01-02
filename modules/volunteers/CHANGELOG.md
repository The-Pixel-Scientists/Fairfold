# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- Attendance saved from a page opened before a colleague recorded theirs is
  refused, instead of removing the hours they entered.
- A volunteer who logs hours from before they started is told "before the day
  you started", not "they".

## v1.2.3

### Fixed

- A day takes 24 hours at most, from the day the volunteer started.
- An expense claim needs a role that has started. Staff are told of repeats,
  claims more than 12 months old and amounts far above the usual.
- Claims sent back, and changed or removed checks, thanks, hours and rates, keep
  what they said before.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: hours, expenses and evidence.

## v1.2.0

- An import takes a CSV saved by Excel on Windows, with its accents, and a cell
  wrapped over two lines no longer stops the file.

## Up to v1.1.2

- The first version of Volunteers (migrations 0410 to 0413,
  [ADR 0076](../../docs/adr/0076-volunteers.md)): roles published on the
  portal, applications through the organisation's own forms, its own stages,
  references, checks and training with reminders before they lapse, shifts
  with sign-up and a warning when two overlap, hours, expenses with approval,
  thank-yous, leaving, and figures over time.
- A volunteer's own pages in the portal.
- Volunteering on a person's CRM page, for staff who may read it.
- Emails to volunteers about their shifts, applications and expense claims
  (migration 0429), which an organisation can switch off.
- Seven warehouse tables, at model version 14.
