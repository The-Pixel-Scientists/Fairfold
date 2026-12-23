# Changelog

Newest first, one section per release tag, such as `assure-v0.1.0`. Changes
not yet released sit under "Unreleased".

## Unreleased

Planned as `assure-v0.1.0`, the first release, for the wave 1 launch in March
2027 with Gate 1. It is not released yet.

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
