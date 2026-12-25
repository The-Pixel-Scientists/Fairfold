# ADR 0078: Membership

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

Issue #373 asks for a tool that keeps members, their subscriptions, their
events and their professional development. It follows the shape
[ADR 0076](0076-volunteers.md) set for tools about people.

Constraints:

- [ADR 0017](0017-bespoke-crm-party-core.md): people and organisations are in
  the shared record, and no tool keeps names or addresses of its own.
- [ADR 0019](0019-tenant-addresses-public-pages-and-theming.md): pages read
  before sign-in set no tenant.
- [ADR 0036](0036-anonymous-public-submissions.md) and
  [ADR 0038](0038-workflow-and-approvals.md): forms and sign-off are the
  platform's.
- [ADR 0041](0041-money-and-the-finance-boundary.md): Fairfold keeps no ledger
  and takes no card details.
- Organisations differ in what they call grades, what they charge and when a
  year starts. None of that can be in the code.

## Decision

### One row for each member, and one for each term

`membership.member` is a person's or an organisation's membership. Someone who
leaves and comes back is the same member with the same number. A
`membership.term` is a span of days in one grade, and the database refuses two
that overlap for one member. Whether somebody belongs is worked out from their
terms and the day they left. It is not a mark that a job has to keep right.

What staff see, such as **Late to renew**, is worked out from the same days
when it is read.

A change of grade ends the current term the day before and starts another in the
new grade, to the same last day. The figures count that as one membership
carrying on.

### Nobody lapses until a person says so

The worker asks for the next term's subscription once, when the organisation's
time to renew begins, and sends the reminders its settings name. It does not end
a membership or start a term. A payment starts the next term, or a member of
staff does. Late payers are often waiting on a cheque or on each other, and a
membership that ended by itself is a mistake someone has to apologise for.

A member whose allowed days have run out shows on the overview until somebody
lets them lapse, renews them or records that they left. Doing it to several at
once leaves alone anyone whose term is not over.

### Amounts due and what was paid

A `membership.charge` is one amount asked for. Each `membership.payment` towards
it is a row that is never changed or deleted: a refund is another row, and so is
a correction, which names the payment it takes back. What is owed is what was
asked less the sum of the rows. The server holds the amount while it adds one,
so two people recording a payment at once cannot take it above what was asked.

A subscription carries the days it is for. Paying it in full makes that term.
Taking a payment back opens the amount again and keeps the term, because the
member had it. Writing an amount off says whether the member still gets what it
was for.

Fairfold is not told of payments by a bank or a card provider. A reference is
free text for finding a payment on a statement, and the form says never to put a
card number in it. A price is one amount, with no tax worked out.

### An event is the one in Communications

`membership.event` adds places, prices and a closing day to an event in
`engage`, and a booking points at that event's attendance. There is one list of
who is coming, whichever tool it was written in. A price is set for each grade,
with one for everyone else.

An organisation books a place for one of its contacts, so that there is always
a person to expect.

### Professional development is the member's own

A year's plan, goals, activities and evidence are written by the member and
changed by nobody else. Staff read them, and reading one is in the audit log.
Members can change the current year and the two before it.

A review draws a sample. The draw orders the members who qualify by a hash of
their id with a random seed, and takes the first ones, as the audits in Grants
do. The seed, the method and the number who could have been picked are kept, so
that anyone can repeat it. Each member is asked to send their record, which is
then fixed until the review sends it back. A person decides each one. The page
shows how much was logged beside what the grade asks for, and never whether that
is enough. No one decides their own.

### Members choose to be in the directory

A directory entry is hidden until the member shows it. It holds what they wrote
for it, their name and their grade, and their email address only if they tick
that too. An organisation chooses whether the directory is for anyone, for
members who are up to date, or for nobody. The entry keeps which of these the
member was told when they saved it, so opening a members' directory to anyone
shows nobody to the public until they have agreed to that.

A name someone looks for is sent in the body of a request. It is not in an
address, where a browser or a log would keep it.

### Three functions run as owners of their own

- `membership.public_grades(slug)` returns the published fields of the grades
  that are open to apply for.
- `membership.public_directory(...)` returns entries their members show, where
  the organisation opens its directory to anyone.
- `membership.erase_evidence(member)` lets go of an erased member's files. It
  checks for itself that the person has been erased.

Each has an owner role with only the rights it needs, so the database roles
script moves to version 12.

### Erasing a member keeps the amounts

Everything written by or about an erased member is cleared, their evidence is
deleted, and whatever was open ends: their membership, an application, what they
owed and places to come. Ids, days, codes and amounts stay. They name nobody
once the person is erased, and the organisation's accounts rest on them. A
trigger refuses any other change to an erased member's rows.

### The register stays when the writing goes

An organisation can say how many years to keep what a former member wrote
(migration 0466). The nightly retention job then clears the words, evidence,
directory entry and contacts of anyone who left, lapsed or was turned away
longer ago than that. Someone who left and was turned away on coming back is
counted from that decision. It waits for a legal hold, on them or on somebody
who looks after an organisation's membership, an amount still owed or an open
application. The person stays named, with their number, grades, dates and
payments, because a professional body answers for who was a member many years
later. Volunteers makes the other choice and takes the name off
([ADR 0076](0076-volunteers.md)).

### A certificate is made, not kept

A member can download a certificate if the organisation gives one (migration
0477). It is made from the record when somebody asks, and never stored, so there
is no second record of who is a member to put right or to erase. It says the day
the membership runs to, and there is none once that day has gone. It carries no
code to check it by: the directory answers for who is a member, for those who
chose to be in it.

### The warehouse

Members, terms, amounts, payments, places, activities and reviews go to the
shared warehouse without anything anyone wrote. This takes the warehouse model
to version 26.

## Consequences

- An organisation has to look at the overview to let people lapse. The figures
  leave out anyone whose term has run out, so they do not overstate how many
  members there are.
- Payments are typed in, one by one or several together. Bringing in a bank
  statement can be added without changing how they are kept.
- When two people's records are merged, the one that stays takes the better
  standing of the two and every term that fits. Terms both had over the same
  days stay with the record that was merged away, because both were true. That
  record is then history and counts for nobody.
- Prices stay in one currency once anyone has been asked to pay, so that no
  total adds two together. An organisation that changes its own currency after
  that goes on asking its members in the old one.
- Someone who is not a member can still come to a members' event. They are
  booked in Communications and pay the organisation directly.
- Card and Direct Debit payments need a provider and a decision of their own.
