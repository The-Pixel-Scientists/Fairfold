# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- "Awarded" and "Awarded by programme" count nothing for an offer that was
  withdrawn. The starter dashboards leave it out too, except for what was paid on it.

## v1.2.3

### Fixed

- The grants dashboard adds up awards as they stand after variations.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: dashboards, the rule on small numbers and when a report
  is emailed.
- Reports show due diligence checklists, ratings, incomes and visits to those
  who may open them in Due Diligence.
- A report emailed to a team stops while whoever set it up is suspended, and for
  good once they have left.
- Reporting goes by its own name when it refuses somebody.

## v1.2.2

### Added

- A table of gifts given back, so that a report can count each gift in the year
  it came in and take it off in the year it went back (model version 31).

## v1.2.1

### Added

- A ready-made dashboard for every tool, which can be copied and changed
  (migration 0590, ADR 0140).
- Headline figures with targets, and heat maps, on a dashboard.
- Reports that count only some rows, such as those due before today.

### Changed

- A report shows a tool's records to people whose role opens them in that
  tool, and **Table to read** lists only those. To let an analyst report on
  more, give them a role that opens the tool.

### Fixed

- A month in which nothing happened keeps its place in a chart, and one still
  running says so.

## Up to v1.2.0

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
  changed (migration 0406, #367).
- Names, contact details and addresses in a funder's own warehouse, in tables
  of their own, if the funder turns it on. It is off until then, and turning it
  off empties those tables (migration 0407, #368).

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
