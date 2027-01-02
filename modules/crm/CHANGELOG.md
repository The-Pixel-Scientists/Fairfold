# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- A mailing to a segment leaves out records merged into another.

## v1.2.3

### Fixed

- Any two records can be compared and merged from either one's page.
- A merge that moved only a partner, a host or a linked document can be undone.
- Importing a file again marks each value corrected by hand since, and a row can
  be left out (migration 0644).
- A person's page in CRM records that they asked you to stop contacting them, and
  mailings leave them out. The stop holds when their record is merged into another
  (migration 0646).
- What somebody changes in their own details, and in your own fields, is kept in
  the value history.
- Saving further details keeps the values nobody changed. Before a choice is
  removed, Settings says how many records use it.
- Staff can correct the email address of somebody with no account.
- An organisation's saved registration number stays until the funder removes it,
  and the portal says so.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: a contact list, the grants on a logged email, and email
  logging.

## v1.2.2

### Changed

- The page that erases somebody says first that every kept email they are in is
  emptied for everyone, and the emptied email no longer says they asked for it.

## v1.2.1

### Added

- Figures brought back from the funder's own warehouse, shown on the organisation
  they are about (migration 0580, ADR 0130,
  [guide](../../docs/admin/figures-from-your-warehouse.md)).

### Fixed

- An email pasted twice is kept once, and one with no date says so.
- Subject access and erasure find emails kept before the person was in the
  records (migration 0586).
- Erasing somebody who used to work for the funder no longer clears emails about
  the people they wrote to, for emails filed from this version on.

## v1.2.0

### Added

- An email dragged onto a person or an organisation is kept there with its
  attachments, and is on its writer's timeline too. The words are kept, not the
  original file (ADR 0110).
- A Relationships page: when somebody last spoke to each group of organisations,
  how they are linked, and who is known but was never funded
  ([guide](../../docs/admin/relationships.md)).

### Fixed

- An import takes a CSV saved by Excel on Windows, with its accents and pound
  signs, leaves out empty rows, and spots the same record twice in one file
  whichever apostrophe it has.
- A row in a file that names a record exactly is matched to that record. It could
  be offered as a change to another with a similar name.

## Up to v1.1.2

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
