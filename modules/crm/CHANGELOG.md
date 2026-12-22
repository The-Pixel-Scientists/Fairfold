# Changelog

Newest first, one section per release tag, such as `crm-v0.1.0`. Changes not
yet released sit under "Unreleased".

## Unreleased

Planned as `crm-v0.1.0`, the first release, for the wave 1 launch in March
2027 with Gate 1. It is not released yet.

### Added

- Search for organisations and people, and a page for each record with its
  timeline and the history of its values.
- Possible duplicates, a side-by-side comparison, and merges that a named
  member of staff confirms.
- Lists and saved segments.
- Verifying identifiers, adding a person to an organisation, and recording
  notes, calls, meetings and emails, through the API.

- Lists, timeline items, relationships and merges reach the warehouse, with
  organisations by id and people only counted (migration 0404, #370).

### Security

- Every table is isolated by tenant in the database.
- Merging and confirming an import ask you to confirm it is you.
- Merges, imports and list and segment changes are audited, and so are
  searches and record views.
