# ADR 0077: Recruitment

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

Issue #372 asks for a tool that takes a post from the decision to recruit to
an accepted offer, with shortlisting that keeps bias out. It follows the
shape [ADR 0076](0076-volunteers.md) set for tools about people.

Constraints:

- [ADR 0017](0017-bespoke-crm-party-core.md): people are in the shared
  record, and no tool keeps names or addresses of its own.
- [ADR 0019](0019-tenant-addresses-public-pages-and-theming.md) and
  [ADR 0036](0036-anonymous-public-submissions.md): pages read before sign-in
  set no tenant, and forms are the platform's.
- [ADR 0032](0032-equality-and-monitoring-data.md): equality answers are kept
  apart from what they are about, and are only ever counted.
- [ADR 0038](0038-workflow-and-approvals.md): sign-off is the platform's.
- [ADR 0041](0041-money-and-the-finance-boundary.md): Fairfold carries out no
  criminal record checks and runs no payroll.
- Recruitment ends at an accepted offer. Fairfold holds no staff records.

## Decision

### One row for each application, not for each person

`people.candidate` is one person's application for one job. Someone who
applies for three jobs is three candidates, each with their own number,
stage and history, and each deleted on its own day. The person is in the
shared record.

### Recruiting is approved by someone else

A vacancy starts as a draft. Where the organisation asks for approval, a
member who did not ask approves it through the platform's approvals. Changing
the number of posts, the pay or the contract afterwards sends it back for
approval, because those are what was approved. An organisation can turn
approval off.

### Shortlisting without names

A vacancy says whether names are hidden while it is shortlisted. For
everyone who shortlists, whatever else they may do in Fairfold, its
candidates are then numbers. Their names, contact details, files and any
answers the form marks as saying who someone is are gone, and so is any other
question the organisation picks. The API leaves these out of its answer. It
does not send them for the page to hide.

This holds everywhere a name could show: the candidate's page and its
history, lists, scoring, interviews, the search and the person's own CRM
page. A search for a name leaves out candidates the reader may not name, so
that finding nothing cannot be told apart from finding someone. On the
person's page the reader is told that there may be more than is shown,
whether or not there is.

What a reader may be told is worked out for each application. The same person
can be named in one job and hidden in another on the same page.

Names show once shortlisting is finished. A candidate who has moved on to an
interview is named before that, because someone has to meet them. What names
are hidden from, the form, and the questions held back are fixed once the job
is advertised.

### Scores are given alone

Everyone on the panel scores each candidate against the job's criteria, on
the organisation's own scale. A member sees the others' scores for a
candidate once they have sent their own, and sent scores are fixed. A member
who works with candidates can return a sheet to its scorer with a reason,
which the history keeps.

### A person makes every decision

The scores are shown side by side with an average, in the order people applied
and never in the order of their scores. No score moves, turns down or
recommends anyone. Someone moves each candidate, and the record keeps who did,
when, which of the organisation's reasons they chose and what they wrote.

### Checks are recorded as seen

As in ADR 0076, what an organisation sees before someone starts is recorded
as its name, its level, the day and who saw it. There is no column for a
number, a result or a file.

### Equality answers are apart, and counted by the year

Answers are in a table of their own that names the candidate, given under
their own consent and withdrawn at any time. No list, page, score, export or
warehouse table reads it, and a database test fails if a view or a function
starts to.

A single job has too few candidates to report on. Reporting counts the
answers of every job whose shortlisting finished in one of the organisation's
financial years, once that year has ended, through the same function that
holds back small groups for a grant round.

### Records are deleted on the organisation's schedule

The organisation sets how many months to keep someone who was not hired and
someone who was. Each morning the worker deletes what is held about each
candidate whose time is up: their answers, message, files, what anyone wrote
about them, what an offer said, checks and equality answers, the link to the
person, and their own account where a row says it was they who made or changed
it. The dates, stages and scores that stay say nothing about who they
were, and the figures rest on them. `people.clear_candidate()` checks the time
for itself, so nobody can delete a record early. Erasing the person does the
same at once.

Candidates can read on the portal the day their record will be deleted.

### Open jobs are public through one function

`people.public_vacancies(slug)` follows `volunteers.public_roles()`: a
security definer function with its own owner role, which returns the published
fields of jobs that are open now. `people.clear_candidate()` has an owner role
of its own too, so the database roles script moves to version 11.

### The warehouse is told of applications and not of applicants

Jobs, applications, moves, interviews and offers go to the shared warehouse
with no id of the person. That someone applied for a job stays on
Recruitment's own pages. This takes the warehouse model to version 12.

## Consequences

- Administrators gain the platform's permission to decide approvals. Until
  now none of the approvals Fairfold shipped was theirs to give, and approving
  a post is. Each approval still needs its own permission as well.
- A year's equality figures get smaller as the records behind them are
  deleted. An organisation that wants the first figures notes them before then.
- A member who shortlists cannot also be the person who answers a candidate's
  call about their application until shortlisting is finished. A small team
  can leave one member off the panel, or turn hiding names off for that job.
- Reopening a job starts its shortlisting again, so that people who apply late
  are treated as the first ones were.
- An offer is a record of what was offered and answered. The contract and
  everything after it are for the organisation's own staff system.
