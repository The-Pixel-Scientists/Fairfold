# ADR 0076: Volunteers

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

Issue #371 asks for a tool that finds, checks, schedules and thanks
volunteers. It is the first of three tools about people an organisation
works with, before Recruitment and Membership, so what it decides about
their records sets the pattern.

Constraints:

- [ADR 0017](0017-bespoke-crm-party-core.md): people are in the shared
  record, and no tool keeps names or addresses of its own.
- [ADR 0019](0019-tenant-addresses-public-pages-and-theming.md): pages read
  before sign-in set no tenant and publish a fixed list of fields.
- [ADR 0036](0036-anonymous-public-submissions.md): forms are the platform's.
- [ADR 0038](0038-workflow-and-approvals.md): sign-off is the platform's.
- [ADR 0041](0041-money-and-the-finance-boundary.md): Fairfold carries out
  no criminal record checks and makes no payments itself.
- Every organisation runs volunteering its own way, so stages, checks and
  words are theirs.

## Decision

### One row ties a person to volunteering

`volunteers.volunteer` names a person in the shared record and holds the day
they got in touch, the day they left and staff's note. Everything else about
them (their part in each role, checks, places on shifts, hours, claims and
thank-yous) names that row and not the person. One path then serves subject
access, erasure and a merge, and the same person can be a volunteer, a
member and a grantee without any tool knowing about the others. The
person's page in the CRM shows their volunteering to staff who may read
volunteer records, and leaves it out for anyone else.

### Stages belong to the organisation, and each has one of four kinds

An organisation names its own stages, in its own order. Each is of one kind:
applying, active, paused or ended. The code reads the kind and never the
name, so a new stage needs no change to it.

### What is missing is shown, and a person decides

A role asks for some of the organisation's requirements: references, checks,
training or agreements. For each volunteer the page says how many are in
place, which have lapsed and what is missing. Moving someone into a stage
does nothing about a gap, warns about it, or refuses the move, as the
organisation sets for that stage. After a warning a member may go ahead, and
the record keeps how much was missing. Nothing moves, scores or turns away
anyone by itself, including when a check lapses.

### A check is recorded as seen

A record of a check holds its kind, its level, its date, when it lapses, who
saw it and when. There is no column for a certificate number, a result or a
file, and the form says not to write down what a certificate says. The tests
fail if a column is added to the table, so that adding one is a decision and
not an accident. If an organisation must hold more, it holds it elsewhere.

### Applying uses the form engine

A role names one of the organisation's own forms, or none, in which case the
applicant writes a short message. The answers stay in Forms, under its
permissions, retention and erasure. Volunteers holds the link.

### Open roles are public, through one function

`volunteers.public_roles(slug)` follows `grants.public_open_rounds()`: a
security definer function with its own owner role, which sets no tenant and
returns only published fields of roles that are open today. Its owner role is
new, so the database roles script moves to version 10.

The public answer about an organisation (its name and look) gains `open`: the
tools that have something open now. The portal's start page uses it to offer
volunteering, or grants, to someone who has not signed in. It adds one public
fact, which the lists themselves already publish.

### Expenses are approved by someone else, and paid elsewhere

Whoever checks a claim asks for approval through the platform's approvals,
which refuse a decision by the member who asked. Miles, or any other kind
with a rate, are priced by the server at the organisation's rate. A member
records that a claim was paid, when and how. Fairfold moves no money.

### Reminders name nobody

Each morning, members who work with volunteers get one email at most that
says how many checks or courses lapse soon or have lapsed, with a link to the
list. It names no one, because a mailbox is a poorer place for that than the
list.

### An email about a shift says when, and no more

A volunteer is emailed when staff change a place of theirs or a shift they
have a place on. The email gives the day and time, because somebody may be
about to set off. It leaves out the role and the place, which can say who the
organisation helps. News of an application or a claim is read on the portal.
An organisation can switch these emails off.

### Nothing anyone wrote reaches the warehouse

Roles, parts in roles, shifts, places, hours and claims are fed to the shared
warehouse as ids, days, codes, times and amounts. Notes, reasons and checks
are not. This takes the warehouse model to version 11.

### Kept until the organisation says otherwise

An insurer or an inquiry may ask, years later, who volunteered and what was
checked. Volunteer records are kept until the person is erased, unless the
organisation sets how many years to keep them after someone stops
(migration 0465). The nightly retention job then unlinks the person from the
record, takes their own account off the rows they made on the portal, and
deletes what was written about them. The audit log keeps its own record of who
did what until its own time is up. The job waits for a legal hold, an
unfinished claim or unconfirmed hours. The contact record stays. Erasure
clears everything written about them and ends what was open, and leaves the
days, hours and amounts that the organisation's own accounts rest on.

## Consequences

- Recruitment and Membership follow the same shape: one row that ties a
  person to the tool, stages with a fixed kind behind an organisation's own
  name, and public lists through one function each.
- Installs must run the database roles script again. The Compose and Helm
  kits do this on every upgrade.
- A cleared record belongs to nobody, so `volunteer.person_id` can be null and
  the staff pages leave such volunteers out of their lists. The warehouse keeps
  the row for its totals, which takes its contract to version 2.
- A shift belongs to one role. A day that needs several roles is several
  shifts.
