# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- Putting a framework's outcomes or indicators in a new order is in the audit log,
  with the order before.

## v1.2.3

### Fixed

- Progress counts only the results in a target's own dates and programme, so some
  percentages will be lower than before.
- A grantee's figure for dates already reported, or before the grant's agreed
  start, is refused.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: an outcome's target and the figures a grantee reports.

## Up to v1.2.0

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
