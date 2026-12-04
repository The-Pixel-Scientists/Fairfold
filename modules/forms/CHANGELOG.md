# Changelog

Newest first, one section per release tag, such as `forms-v0.1.0`. Changes
not yet released sit under "Unreleased".

## Unreleased

Planned as `forms-v0.1.0`, the first release, for the wave 1 launch in March
2027 with Gate 1. It is not released yet.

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
