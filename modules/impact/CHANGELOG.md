# Changelog

Newest first, one section per release tag, such as `impact-v0.1.0`. Changes
not yet released sit under "Unreleased".

## Unreleased

Planned as `impact-v0.1.0`, the first release, for the wave 2 launch in June
2027. It is not released yet.

### Added

- Outcomes frameworks of outcomes and indicators, versioned.
- A funder's own unit name for an indicator that counts something.
- Targets for the funder as a whole or for one programme, with a baseline.
- Results from the funder's own measurement or from a grantee's report,
  linked to the application.
- Indicators as questions in a progress report's form, whose answers arrive
  as figures for staff to accept.
- The progress report a result came from, on the result, in the download and
  in the warehouse.
- Progress for each indicator against its target, for every programme or one.
- Results from a project the charity runs itself, recorded in Activities.
- Indicators as questions in Forms, whose answers are added up or averaged and
  recorded as a result that names the form.
- Results counted from a casework service's cases, which name the service
  (migration 0473).
- Learning notes on a framework or an outcome.
- Frameworks, targets and results in the warehouse snapshot and in reports.

### Security

- Every table is isolated by tenant in the database.
- Creating, changing and archiving a framework, and every target, result and
  note, are audited.
- A result's note, its evidence and learning notes never reach the warehouse.
