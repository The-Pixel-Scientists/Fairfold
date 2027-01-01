# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.3

### Fixed

- A form can't be saved over newer answers from another window or device. The page
  shows both and asks which to keep.
- Downloading every response needs the permission to export them, which the shipped
  roles that read responses now have. Tick it in a role you have made or changed.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: a form's settings and how long its responses are kept,
  and a response's follow-up and place.

## v1.2.2

### Added

- A table's total can be held to another answer, such as a budget to the amount
  asked for.

## v1.2.0

### Added

- Questions that run from agree to disagree, on a scale whose words you choose,
  and an earliest and a latest date on a date question. Application and progress
  report forms have both too.

### Fixed

- The file of responses gives when each came in as a date and time that a
  spreadsheet can sort.

## Up to v1.1.2

### Added

- A form builder with sections, branching questions and a preview, on the
  same form engine as grant applications.
- Publishing a form as a fixed, numbered version.
- Forms for people who sign in, for anyone, or for both.
- Three feedback templates to start from.
- A list of responses to filter and read, with counts and spam marking.
- How long responses are kept, set for each form.

### Security

- Every table is isolated by tenant in the database.
- Forms open to anyone are protected by rate limits and a short check in the
  browser, and set no cookie.
- Changing how long responses are kept asks you to confirm it is you.
