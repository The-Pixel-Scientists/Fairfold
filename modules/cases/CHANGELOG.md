# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- A case that is closed and opened again counts as started once in **Figures**,
  in the month it started.

## v1.2.3

### Fixed

- A concern, and how a case was closed, keep what they said before (migration
  0650).
- A start that was undone no longer sets the waiting time, a corrected note no
  longer counts as contact, and a case closed twice counts once. The migration
  corrects dates already recorded.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: services, and an assessment form and its draft.
- Somebody whose role opens no case goes to the page it does open, the settings or
  the figures, or is told who to ask.
- The tabs leave out the overview for somebody who may not read cases.
- Choosing an organisation or a person needs only the permission to view them.

## v1.2.2

### Fixed

- A client is reminded again when an appointment moves back to an earlier plan.

## Up to v1.2.0

- Cases from referral to close: intake by staff or from a public form, a
  waiting list, notes, goals and actions, appointments, concerns, documents and
  assessments the organisation designs (migration 0438).
- Cases kept to the people and teams on them, by the API and by row-level
  security, with every reading audited.
- Emergency access for a safeguarding lead, with a queue for whoever checks it,
  alerts by email, and a way to hand on a case nobody can open
  (migration 0437).
- Copies for the person, erasure, and a keeping time for each service.
- Figures over 12, 24 or 36 months, and counts for the warehouse with small
  numbers withheld.
- A service's numbers recorded as results in Impact, never one from 1 to 4.
- Settings for services, assessments and lists.
- Appointment reminders by email, off until a service turns them on and only to
  clients who agreed, in words that say nothing about the service
  (migration 0494).
