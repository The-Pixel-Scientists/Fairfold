# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.3

### Fixed

- A request made in the portal keeps the person's own words, and they are told if
  its kind changes.
- A request or breach entered late says when it was entered. Closing a request as
  completed with nothing sent asks first.
- An impact assessment can't be approved when its words changed after it was
  opened.
- A breach past its 72 hours comes first on the overview.
- Closing an objection asks whether it was to marketing, and stops all of it if
  so.
- The page before an erasure lists the person's open requests and grants, what the
  law keeps and any legal hold.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: a request's tasks and the settings for requests made in
  the portal.

## Up to v1.2.0

### Added

- The way between Data Protection's own pages is a row of tabs under the title.
- Rights requests with deadline tracking, extensions and a clock you can stop.
- Export and erasure of a person's data across every tool, each started by a
  named person.
- A breach log with the 72-hour clock.
- A register of data protection impact assessments, with screening, sign-off
  and a template.
- Records of processing generated from how every tool classifies its data.
- A person's consent history.
- A request's due date moves on past the days off a funder records in
  settings, such as bank holidays, as well as weekends.
- Everyone who may manage rights requests gets an email when a request is due
  within 7 days and again if it becomes overdue. The email names no one.
- People send a request from the applicant portal, after confirming it is
  them, follow it there, write to you about it and withdraw it. You choose
  whether the portal takes requests and what the page says.
- Legal holds: nobody can erase a person while one is open, and their closed
  requests, form responses and job applications are not deleted for their age.
- Before anyone erases a person, the request shows what the law keeps, until
  when, and why.
- Closed requests, lifted holds and breaches are deleted after six years, or
  the period you set under Data retention.
- Each request shows who changed it and when.
- Rights requests, breaches, assessments, activities and processors reach the
  warehouse as codes, counts and dates, without whose request it was
  (migration 0405, #370).

### Changed

- Recording a request picks the person from a search instead of asking for
  the id of their record.
- A breach whose current assessment says the ICO need not be told no longer
  counts down to, or past, the 72-hour deadline.
- Records of processing lists your own activities and processors first, and
  folds the generated record by tool, with counts for each.
- A signed-off DPIA no longer offers a status to pick: saving reopens it as
  a draft.

### Security

- Every table is isolated by tenant in the database.
- Exporting and erasing a person's data ask you to confirm it is you.
- Every request, breach and assessment change is audited.
