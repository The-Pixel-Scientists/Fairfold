# ADR 0050: File types by purpose, and CSV for imports

- **Status:** proposed
- **Date:** 2026-12-05
- **Deciders:** Aaron Gardner

## Context

[ADR 0047](0047-file-uploads.md) lets the platform store seven file types,
each found from its bytes: PDF, Word, Excel, OpenDocument text and
spreadsheet, JPEG and PNG. They are what an applicant may attach to a form's
file question, and the only types a download serves.

The CRM imports organisations and people from a CSV file
([ADR 0025](0025-party-matching-merge-and-search.md)). The import's contract
and its row checks are built. Its routes start from an uploaded file that has
passed its virus scan, so the platform has to store a CSV file, which none of
ADR 0047's types allow.

A CSV is not like the seven:

- It is plain text, so no signature in its first bytes says what it is.
  Almost any text file reads as CSV.
- A browser that sniffs content can render text as HTML, and a spreadsheet
  runs a cell that starts with `=`, `+`, `-` or `@` as a formula. Excel also
  opens SYLK (text starting `ID;`), with its macros, from a `.csv` name.
- No applicant needs to attach one, and a funder's staff should never be
  offered one as an attachment to download.

## Options considered

1. **Add CSV to ADR 0047's list.** One list, but every file question could
   then take a CSV, and downloads would serve one. It widens what an
   applicant can upload, for a need only staff have.
2. **Types by purpose.** Keep ADR 0047's seven as the attachment types. Add
   a list of import types, and a list of every type the file service
   stores. The file service finds any stored type from the bytes, and each
   upload route names the types its purpose takes, so a type outside the
   route's list is refused as it is today.
3. **A separate upload path for imports**, with its own table and storage.
   Nothing shared with attachments, but a second scanner path, retention
   rule and erasure path to build and review, for the same steps.

## Decision

Option 2.

- `fileTypes` stays ADR 0047's seven: what a form's file question takes and
  a download serves. `importFileTypes` holds `text/csv` alone.
  `storedFileTypes` is both lists together, and is what `app.file` may hold.
- The console and the portal check a file before upload with
  `sniffFileType()`, which finds only the seven. The file service uses `sniffStoredFileType()`, which finds the
  seven first and otherwise CSV. The upload route's own list then decides.
- A file is CSV only if all of these hold:
  - it is well-formed UTF-8, after an optional byte order mark, with no
    control characters but tab, line feed and carriage return;
  - it is not empty and at most ADR 0047's 10 MiB;
  - after any leading spaces and line breaks, it does not start with `<`
    (markup), `#!` (a script) or `ID;` (SYLK).
- Its name must end `.csv`, as ADR 0047's extension rule requires.
- Everything else in ADR 0047 applies unchanged: clamd scans it during the
  request and only a clean file is stored; the size limit; the name rules;
  the storage keys; the audit events; and the classification, with file
  names and content personal.
- The database allows `text/csv` in `app.file` for an upload only. A job's
  output keeps its own rule, JSON or plain text.
- An import starts only from a CSV that the same member uploaded, that is
  clean and unused, and that is not a job's output. Any other file is
  refused in the same way, so the refusal does not say which rule failed.
- A cell that a spreadsheet would run as a formula, or that holds hidden
  characters, fails its row and is never stored. It is not stored with an
  escape character in front.
- Downloads serve only the seven attachment types. A stored CSV is never
  served back.
- A later purpose that needs another type adds its own list in the same way
  and names it in its upload route. It never widens `fileTypes`.

## Consequences

- This amends ADR 0047's "Limits and types": the platform stores a CSV file,
  but only for an import, and an applicant can still attach only the seven.
- `app.file`'s content type check gains `text/csv` (migration 0123).
- The CRM's import routes stay off until the CRM has an upload route. That
  route needs a contract in `modules/crm/src/contracts`, a handler that
  stores with `importFileTypes`, and a screen.
- The import's start rules are checked in the API. A database trigger with
  the same rules is still to come, as a second line.
- A CSV's content is checked for shape only. Whether it holds the right
  columns is the import's own row check.
- No new dependency. The UTF-8 check is our own code in the domain package,
  which has no `TextDecoder` because it uses no DOM or Node.js types.
