# ADR 0116: Checking which grant fits before signing in

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

Someone looking for money had to make an account, add their organisation and
start an application before Fairfold told them they could not have it. Most
funders turn away applications that never met their rules. Each one costs an
applicant an evening and a member of staff a reply.

The eligibility questions already hold the rules, and a round already holds who
can apply and how much it gives. Where a programme funds was only ever in its
summary, as prose.

Constraints:

- Anyone can read the public pages. [ADR 0035](0035-embeds-and-custom-domains.md)
  lists what they may show, and this adds to that list.
- What someone types about their organisation is theirs until they apply.
- A member of staff decides on an application. A page that says no wrongly
  loses a good one.

## Options considered

1. **Send the answers to the server and get a list back.** The rules stay
   private, and we hold what strangers type about themselves.
2. **Send the rules to the page and compare there.** The rules are public, and
   nothing typed leaves the browser.
3. **Do nothing, and ask funders to write better summaries.**

## Decision

Option 2 (migration 0531).

### Where a programme funds

- A programme can say where it funds, in words for applicants and as the starts
  of UK postcodes, such as `NE` or `DH1`. Neither is needed, but postcodes need words beside them. The words can be up
  to 200 characters, and there can be up to 200 postcodes.
- `NE` covers every NE postcode, and `NE1` covers NE1 but not NE10.
- With no postcodes there is no check on place.

### What the page asks

The portal's **Check which grants fit you** asks who is applying, how much they
need, the postcode where the work will happen and the eligibility questions of
the open rounds. A question that several rounds share is asked once. Each
grant then says that it fits, that it does not and why, or what is still to
answer.

It never stops anyone. Every grant keeps its link, whatever the page says.

### What is public

`grants.public_round_checks(slug)` returns, for the same rounds as
`grants.public_open_rounds()` and no others:

- who can apply;
- the programme's area, in words and postcodes;
- each eligibility question that is always asked, with its explanation, its
  answers and which of them stop an application.

The last is new to the public. An applicant could already find it out by
starting an application and answering. A question that depends on another answer
is left out, and is asked when they apply.

Nothing about applicants, staff, budgets, scores or closed rounds is in it.

It has the same owner in the database as `grants.public_open_rounds()`, which it
starts from. [ADR 0023](0023-function-owner-memberships.md) gives each function
an owner of its own. These two read for the same purpose, and the rights check
still refuses an owner anything that is not listed for it.

### What is typed

It is compared in the browser. It is held in memory while the page is open, so
reading about a grant and coming back keeps it, and is dropped on signing out.
It is not sent, put in the address, saved on the device or counted. So a funder cannot see how many people were told no.

## Consequences

- Funders who do not want an answer that stops an application to be public have
  to take that answer out of the form. We say so in the guide.
- A programme's area is in its set-up file, so it copies with the programme.
- The area is not checked again on an application. A postcode is a poor guide to
  where some work happens, so that stays with staff.
- Postcodes are UK only. A funder elsewhere has the words, and no check on
  place.
- Rolling the migration back loses every area written.
