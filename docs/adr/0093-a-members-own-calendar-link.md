# ADR 0093: A member's own calendar link

- **Status:** proposed
- **Date:** 2026-12-25
- **Deciders:** Aaron Gardner

## Context

Shifts, interviews, appointments, visits, meetings and bid deadlines each have
an "Add to your calendar" button, which saves a file. The file is a copy. When
the shift moves, the copy does not, and somebody turns up at the old time
unless they press the button again.

Every calendar app can instead read an address again by itself. It has no
session and cannot sign in, so whatever guards the address has to be in it.

## Options considered

1. **Leave the button.** Nothing new is exposed, and a moved shift stays wrong.
2. **Write to people's calendars** through Google's and Microsoft's own
   services. Each needs an agreement with a company, a consent screen, and
   access to read or write somebody's whole calendar.
3. **An address of the member's own to read from**, with a secret in it.

## Decision

Option 3 (migration 0475).

- A member can have one link for the console and one for the portal. They make
  it on their own account page, and nobody can make one for them.
- The address is shown once. Only the SHA-256 hash of its secret is kept.
  Making another, or stopping it, ends the one before.
- **The link says who is asking and nothing else.** Each read goes through the
  same policy as the member's own page: the module switch, the permission, the
  scope and row-level security, as they stand at that moment.
- It ends when their membership does, and with whatever signs them out
  everywhere, as an agent's connection does (ADR 0048): a new password or email
  address, or a change to their authenticator app or passkeys.
- It holds only what is still to come. An entry says what and when, and links to
  the page. **It never names a person a record is about.** A case appointment
  gives the case's reference and no place.
- A read that fails part of the way fails whole. A calendar that was given
  fewer dates would take the rest away.
- Every key that does not count gets the same "not found".

The secret is in the address's query, because calendar apps take nothing but an
address. Our proxy and API leave the query out of their logs. The page does not
offer a `webcal:` link, which would send the secret unencrypted.

## Consequences

- Anyone who has the address can read those dates until the link is stopped. The
  page says so, says when a calendar last read it, and stops it in one press.
- A load balancer or host in front of Fairfold may log whole addresses, as
  Google Cloud Run does. Whoever can read those logs can read the links in them,
  so they need the same care as a backup.
- The dates are kept by whichever company runs the calendar, as they are when
  somebody uses the button.
- How soon a change arrives is up to the calendar app. We ask for every hour.
  Some take a day, so a link does not replace telling people that a shift has
  moved.
- A read is not written to the audit log, because an app that asks every few
  minutes would fill it. Making and stopping a link are.
- A tool that gives people something to go to can add its dates by naming the
  page that shows them.
