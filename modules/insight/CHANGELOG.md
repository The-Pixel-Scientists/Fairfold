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
- Equality monitoring reports broken down by outcome or by the furthest stage
  reached, with each figure's share of its group, and a CSV file of what the
  report shows (#369).
- Warehouse feeds that send soon after a change and read only the tools that
  changed (migration 0405, #367).
- Names, contact details and addresses in a funder's own warehouse, in tables
  of their own, if the funder turns it on. It is off until then, and turning it
  off empties those tables (migration 0406, #368).

### Changed

- A warehouse report shows its figures as soon as it opens. An equality
  monitoring report still counts only when you run it.
- A hidden figure in an equality monitoring report reads "Hidden", not "Fewer
  than 10", because some hidden groups are larger than that.
- An empty list of publication runs says what a run is and offers to
  prepare one.

### Security

- Every table is isolated by tenant in the database.
- Special category data never enters the warehouse. Names, contact details and
  addresses are sent only if a funder turns that on (#368).
- Equality monitoring figures are counted inside the console only, and each
  run is recorded.
