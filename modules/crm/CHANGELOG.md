# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## Up to v1.1.1

### Added

- Search for organisations and people, and a page for each record with its
  timeline and the history of its values.
- Possible duplicates, a side-by-side comparison, and merges that a named
  member of staff confirms.
- Lists and saved segments.
- Verifying identifiers, adding a person to an organisation, and recording
  notes, calls, meetings and emails, through the API.

- Lists, timeline items, relationships and merges reach the warehouse, with
  organisations by id and people only counted (migration 0405, #370).

### Security

- Every table is isolated by tenant in the database.
- Merging and confirming an import ask you to confirm it is you.
- Merges, imports and list and segment changes are audited, and so are
  searches and record views.
