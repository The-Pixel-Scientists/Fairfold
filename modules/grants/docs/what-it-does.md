# What the grants module does today

The grants module runs one funding round from start to finish. A funder sets up
a programme and a round, builds the application form, takes applications,
checks eligibility, has reviewers score them blind, records decisions
privately, releases them to the applicants, and exports the result. It is on by
default, and a funder's administrator can switch it off for that funder. Its
data stays and comes back when it is switched on again.

This page describes what the first release built, in October 2026. Much has
been added since, from messaging and board packs to flows and currencies: the
[module readme](../README.md) and the [roadmap](../../../docs/ROADMAP.md) say
what. For a walk through it on a laptop, see
[the demo script](../../../docs/demo/mvp1-demo.md).

## What a funder can do

**Set up.** A programme manager creates a programme (a title, a summary, a
status) and adds rounds to it. A round has opening and closing times in the
funder's time zone, a budget, the smallest and largest award, and a policy for
applications that arrive late: refuse them, or accept and flag them. A round
starts with three stages (Intake, Review and Decision), which can be renamed,
added to and reordered. The Review stage has a rubric of weighted criteria,
each scored 1 to 5 by default, with a description of every score if the funder
writes one. A rubric can start from any other stage's, and its scoring is fixed
once a reviewer saves a score. Each stage with a rubric holds one kind of review. The
defaults are an assessment, due diligence, a peer review, a check that the
application is ready for committee, and a closeout review; a funder can use
its own kinds as well, each a short key such as `site_visit`, and every kind
has its own criteria, reviewers
and, if the manager sets one, a date the reviews are due. An application moved
through several stages gets a review of each kind, and a reviewer sees which
kind each review is and which are overdue. Each programme has the outcome emails for accepted,
waitlisted and declined applications, with merge fields such as the
organisation's name. Every change to a programme, round, stage, rubric or email
is kept in a configuration history, with who made it and what changed.

**Build the form.** A round has an application form made of sections of
questions. The question types are short and long text (with limits on
characters or words), numbers, amounts in pounds, yes or no, one or several
choices, dates, email addresses, phone numbers, web addresses, UK addresses,
addresses in any country,
explanatory text, a table (rows of columns, with a column that can be totalled)
and a file upload (with the types, size and number of files set for the
question). A question can be required, can
show only when an earlier answer says so, and can be an eligibility question
that stops an applicant who gives the wrong answer and tells them why. Each
question says who sees its answer (applicants, staff and reviewers), and can be
marked as an identity field that blind reviewers never see. The manager previews
the form as an applicant sees it, then publishes it as a fixed version. A
published version cannot change, and every application keeps the version it was
started on.

**Take applications.** Applicants see the programmes with a round open, start an
application for one of their organisations, and answer over as many sittings as
they like. Answers save as they type. Eligibility is checked as they go. Files
are checked for type and size, scanned for viruses and stored only if clean.
Before submitting, the applicant sees what is missing. A submitted application
can be withdrawn until its decision is released.

**Triage.** Staff list the submissions, filter them by programme, round, stage,
status, eligibility and lateness, read one with its answers, its files, its
eligibility checks and its history, download its files (each download is
audited), and move up to 200 at a time into another stage.

**Assess.** A manager builds a reviewer pool for a round from the team members
who can review, and assigns reviewers to submissions by hand or automatically,
balancing the open work. Reviews are blind: a reviewer sees the answers that the
form shows reviewers, never an identity field or a file. A reviewer declares a
conflict, which ends the assignment, or scores each criterion by keyboard and
submits. The manager sees the spread of weighted scores for each submission, and
heat maps of a round's scores by criterion and by reviewer. Each stage can use
scores adjusted for reviewers who mark high or low, shown beside the scores as
given.

**Decide and release.** A manager records a decision for a submission (accepted
with an amount, waitlisted or declined), singly or up to 200 at a time. A
decision is private: the applicant sees nothing, and no email goes. Releasing
them is a separate step that needs the manager to confirm it is them again, and
it emails the applicants. Emails that fail can be sent again.

**Budget and payments.** Each submission has a project budget: lines of a
category, such as Staff or Equipment, in a year or a quarter of it, with the
amount planned and, later, the amounts contracted and spent. The page adds
them up and shows the underspend. Once a submission has an award, staff who
record decisions schedule its payments: each due on a date, and either a
liability the funder is bound to pay or contingent on a condition it states,
such as an accepted progress report. Payments never add up to more than the
award. The Commitments page adds up, month by month, every payment not yet
made, liabilities and contingent payments apart, for the finance team.

**Progress reports.** Once a submission has an award, staff who record
decisions schedule the progress reports it owes, each with a title, a due date
and, if they wish, the period it covers. A round's report form can ask for
[indicators from Impact](../../impact/docs/targets-and-results.md), whose
answers wait there for staff to accept. The applicant writes and sends each one from the portal, where it also
appears among their messages. Staff accept a report, or send it back with a
reason, which reaches the applicant as a message and by email; the applicant
then sends it again. The Progress reports page is the overdue ladder: every
report not yet accepted, by how late it is. A report is due soon in the days
before its due date, overdue once it is late, and to escalate once it is late
by a set number of days; a sent report waits for review. Each round sets both
numbers, from 1 to 365 days, and starts with 14 and 28. From the ladder or the
application, staff send the applicant a reminder about a report not yet
sent, as a message and an email, and the ladder counts the reminders.

**Take the data out.** An administrator saves the funder's 360Giving publisher
details and downloads a 360Giving file of a programme's or round's released
awards. The module also feeds the warehouse snapshot with rounds, applications
and scores. Both leave out anything personal and anything not yet released. See
[Load the warehouse snapshot](../../../docs/self-hosting/warehouse-snapshot.md).

## Who can do what

| Role              | Can                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| Programme manager | Set up programmes, rounds and forms; read, triage and assign submissions; record decisions; release them |
| Reviewer          | Score the applications assigned to them, blind                                                           |
| Administrator     | Export 360Giving and the warehouse snapshot, and manage the team and settings                            |
| Applicant         | Apply for open rounds, and read their own applications and outcomes                                      |

Every route checks the permission and the scope on the server. A second funder,
or a second applicant or reviewer in the same funder, gets "not found" for
records that are not theirs.

## What it records

State changes, decisions, assignments, conflicts, reviews, file downloads and
exports write an audit event. Staff reads of an application are audited. An
applicant's autosaves are not: submission is.

## What it leaves out for now

Most of what the first release left out is built now. What is still to do is
in [what v1.2 leaves out](../../../docs/demo/mvp1-known-gaps.md).
