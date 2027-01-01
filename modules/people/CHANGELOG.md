# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- Somebody who has applied for a job leaves it to a colleague: they are not shown
  its questions or guidance, and cannot change or close it.
- A candidate's history shows a file, referee or reference that was removed.
- Recording who came to an interview is refused once if a colleague has changed
  that interview since the page was opened.

## v1.2.3

### Fixed

- Staff are told when a candidate applied before, and each person counts once for
  a vacancy.
- A cleared offer check and a changed salary keep what they said, and a referee
  with the candidate's own name is pointed out.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: interview times, checks, scores, and an advert's
  questions and selection.
- Recruitment opens on the first page somebody may read, so viewing vacancies and
  figures is enough on its own.

## v1.2.0

- Removing a reference also removes the referee's details that the candidate gave.

## Up to v1.1.2

- The first version of Recruitment (migrations 0425 to 0428,
  [ADR 0077](../../docs/adr/0077-recruitment.md)): vacancies with approval to
  recruit, adverts on the portal, applications through the organisation's own
  forms, shortlisting without names, scoring by several people who do not see
  each other's scores first, interviews with times candidates choose, offers,
  checks recorded as seen, and a reason kept for every choice.
- A candidate's own pages in the portal, with equality monitoring kept apart
  from the application.
- What is held about a candidate is deleted a set number of months after their
  application ends.
- Equality monitoring totals for a year of recruitment, in Reporting.
- A person's applications on their CRM page, for staff who may see them.
- Five warehouse tables, at model version 19.
- References asked for by email and answered on a page of their own, with no
  account (migration 0476,
  [ADR 0095](../../docs/adr/0095-references-from-people-with-no-account.md)).
