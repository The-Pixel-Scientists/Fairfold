# Volunteers

**First version, new in v1.0.** It has been tested on synthetic data only.

Finding, checking, scheduling and thanking volunteers.

Like every Fairfold tool, Volunteers works on its own or alongside the
others. It runs on the shared platform: accounts and permissions, an audit
log, the shared record of organisations and people, and the data warehouse.
See the [project README](../../README.md) for the whole suite and what is
built today.

Code name: `volunteers`. The
[administrator guide](../../docs/admin/volunteers.md) says how to set it up
and use it, and [ADR 0076](../../docs/adr/0076-volunteers.md) says why it is
built as it is.

## What is built

- **An overview.** What is waiting: applications, hours, claims, attendance
  not recorded, checks that lapse soon, and shifts that still have places.
- **Roles.** What each role involves, where, how much time it takes, how many
  people it needs and what it asks of them. An open role is on the portal for
  anyone to read, and closes by itself after its closing day.
- **Applications.** People apply on the portal through a form the
  organisation builds in Forms, or with a short message where a role has no
  form. Staff can add someone who got in touch another way, or bring in the
  people who volunteer already from a CSV file.
- **Stages.** From first contact to active, a break and the end, in the
  organisation's own words and order. Each stage says what happens when
  something the role asks for is missing: nothing, a warning, or a refusal.
- **References, checks, training and agreements.** What was asked for, what
  has been seen, by whom, at what level, and when it lapses. A check is only
  ever recorded as seen: there is nowhere to put the certificate or what it
  says. Members who work with volunteers get an email when something will lapse
  soon or has lapsed.
- **Shifts.** One at a time or repeated, with places to fill. Volunteers take
  and give up places on the portal, and are told when two overlap. Staff
  record who came, which logs their hours. Volunteers are emailed when staff
  change a place of theirs, or a shift they have a place on.
- **Hours.** Logged by the volunteer or by staff, and confirmed one at a time
  or together, or sent back with a note.
- **Expenses.** Claimed on the portal, with miles priced at the
  organisation's rate, and receipts kept with the claim; checked by one member
  and approved by another; then recorded as paid.
- **Thank-yous**, shown on the volunteer's own page if staff choose, and a
  record of when and why someone left.
- **Figures over time.** Hours, people joining and leaving, how many stay a
  year, and places on shifts filled and unfilled, by month and by role.
- **The volunteer's own pages.** Where they stand in each role, what is still
  needed from them, their shifts, hours and expenses.
- **On the shared record.** A person's volunteering shows on their CRM page to
  staff who may read volunteer records, and is not mentioned to anyone else.
- **Reporting.** Roles, parts in roles, shifts, places, hours and claims reach
  the data warehouse
  ([data contracts](../insight/docs/data-contracts.md#volunteers-version-1)).
  Nothing anyone wrote about a volunteer does.

## What is not built yet

- A retention period of its own: a volunteer's record is kept until the person
  is erased.
- Sign-off by a volunteer's own lead: anyone who may work with volunteers can
  confirm hours.
- A calendar feed of a volunteer's shifts for their phone.
- Criminal record checks themselves. Fairfold records that a check was seen
  and never carries one out
  ([ADR 0041](../../docs/adr/0041-money-and-the-finance-boundary.md)).
