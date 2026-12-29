# ADR 0099: Reminding clients of appointments

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

People miss appointments they have forgotten, and a reminder helps. In Case
Management a reminder can also do harm. Somebody else may read the client's
email: a partner, a parent, whoever shares the phone. An email that names the
service says why they go.

[ADR 0081](0081-case-management.md) kept every case from the background worker,
which acts for no member. Something has to send the email, and it has to read an
address to do it.

## Options considered

For who is reminded:

1. **Everyone with an email address, unless they object.** Most would be fine.
   The ones who are not would find out by being harmed.
2. **Only where the service sends reminders and the client agreed.**

For what the email says:

3. **Words each organisation writes.** Friendlier, and sooner or later one of
   them names the service.
4. **Fixed words that give the day and the time.**

For what the worker can read:

5. **A function that returns who to remind**, run by a role of its own. Each
   organisation's database needs that role made by hand before it upgrades.
6. **Policies and column rights for the worker on the tables themselves.**

## Decision

Options 2, 4 and 6 (migration 0494).

- **Two agreements, both off to begin with.** A service chooses how many days
  before, from 1 to 7. A client's record says whether they agreed to be emailed
  at that address. An agreement needs an address, and goes when the address does.
- **The email says when.** It leaves out the client's name, the organisation, the
  service, the member of staff, the kind of appointment, the place and any note.
  A test fails if a word is added. The settings page shows the email before it
  is turned on, and says to check the name emails come from, which is one
  setting for the whole installation and is outside this tool's reach.
- **The database holds the rule.** The worker sees a client only if they
  agreed, a case only if it is still going in a service that sends reminders,
  and an appointment only if it is booked on one of those. It can read an
  address and a time. It has no right to a name, a service's name, a place, a
  kind or a note, whatever a job asks for.
- **Asked twice.** The daily scan writes a row for each reminder due, and the job
  that sends it checks everything again. An appointment cancelled or an
  agreement withdrawn in between sends nothing.
- **When.** At about 8:15, from the day the service chose until the day before.
  Never on the day, when it could arrive after they have set off. Once for each
  time an appointment is booked for, so one that moves is reminded of again. If
  the mail server is out of reach until the day itself, the case says that the
  reminder could not be sent.
- **What is kept.** That a reminder was sent, when, and the time it gave. Each is
  recorded in the case's history, which only people who can open the case see.
  No address or text is kept.

## Consequences

- Nothing changes for an organisation until it turns this on.
- Staff still tell people about a booking, a change and a cancellation. The
  screens say so.
- The email reads as if it could come from a dentist. That is the point, and
  some people will wonder who sent it. Staff should tell them what to expect
  when they ask.
- An organisation whose sending name gives the service away should not use
  reminders until it changes that name.
- There is no text message, and no reminder in other languages.
