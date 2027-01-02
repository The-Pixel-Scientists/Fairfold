# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- A visit holds up to 200 follow-up actions, so the ones a phone sends back are all
  kept. Past that the phone keeps its copy and says why.

## v1.2.3

### Fixed

- A confirmed sanctions match shows in the organisation's checks, and suggests the
  highest risk.
- A complete checklist with a No, or a date that has passed, no longer looks
  finished.
- Visits and checklists have a history of what they said.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: a grant's checklist.
- Choosing an organisation or a person needs only the permission to view them.

## v1.2.2

### Added

- An organisation hosting Fairfold itself can turn on the UK Sanctions List and
  the look-ups on the charity registers and Companies House
  ([guide](../../docs/self-hosting/install.md)).

### Fixed

- A registered charity that is insolvent, in administration or under an interim
  manager asks for a check, and no longer shows a green tag.

## v1.2.1

### Fixed

- The visits calendar opens on the month it is where the organisation is.
- A rating set by hand is in the register's file.
- A company in administration is shown as that.

## v1.1.2

### Fixed

- Old records are deleted when their time is up: officers' names 12 months after
  a lookup, and lookups, screening, decisions, ratings and entered incomes after
  6 years. The guides gave these periods and nothing applied them.

### Changed

- The registry panel says why a copy over 12 months old names no officers.

## Up to v1.1.1

### Added

- The way between Due Diligence's own pages is a row of tabs under the title,
  and an organisation's page leads back with breadcrumbs.
- Registry lookups from the Charity Commission and Companies House, kept as
  dated copies and refreshed on request.
- Lookups of Scottish and Northern Irish charities (OSCR and CCNI), read from
  the registers each regulator publishes, downloaded once a day from an
  address the operator sets. **Look up** appears beside a number nobody has
  looked up yet (#396).
- Sanctions screening against the UK sanctions list when an application is
  submitted, with every possible match decided by a named person.
- Advisory flags for possible duplicate applications.
- A list of payees who share bank details, and the same flag on each payee's
  application, compared by fingerprint with nothing unsealed (#396).
- Due diligence checklists, versioned and answered for each application.
- Monitoring visit records, with follow-up and evidence.
- Files for a visit's evidence and a checklist's file questions, added and
  opened from the console (#263).
- Dismissing a duplicate flag with a reason, and linking a register officer
  to a person, from the console.

- Register checks, screenings and how matches were decided, checklists, visits,
  ratings and entered income reach the warehouse, without anyone's name or id
  (migration 0405, #370).

### Security

- Every table is isolated by tenant in the database.
- Deciding a possible sanctions match asks you to confirm it is you.
- Nothing rejects, holds or pays an applicant: a named person decides.
- Lookup refreshes, match decisions, checklist answers and visits are
  audited.
