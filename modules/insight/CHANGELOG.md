# Changelog

Newest first, one section per release tag, such as `insight-v0.1.0`. Changes
not yet released sit under "Unreleased".

## Unreleased

Planned as `insight-v0.1.0`, the first release, for the wave 1 launch in March
2027 with Gate 1. It is not released yet.

### Added

- Data contract pages for every tool that feeds the warehouse.
- The warehouse snapshot, downloaded as a file and loaded into a separate
  database.
- Reports on the warehouse.
- Fair-funding monitoring reports with small numbers hidden.
- Preparation of 360Giving files, a draft SORP grant-making note and annual
  return figures, for a named person to check and submit.
- Starter dashboards in an optional BI service.
- Reports on CRM, Due Diligence, Data Protection and Communications (#370).
  The report form lists tables under the tool each comes from, by the tool's
  name in the menu.

### Changed

- A warehouse report shows its figures as soon as it opens. An equality
  monitoring report still counts only when you run it.
- An empty list of publication runs says what a run is and offers to
  prepare one.

### Security

- Every table is isolated by tenant in the database.
- Personal and special category data never enter the warehouse.
- Equality monitoring figures are counted inside the console only, and each
  run is recorded.
