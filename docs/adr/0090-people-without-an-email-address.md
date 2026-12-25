# ADR 0090: People without an email address

- **Status:** proposed
- **Date:** 2026-12-25
- **Deciders:** Aaron Gardner

## Context

The shared record was built for applicants, who sign up with an email address,
so it required one for every person (ADR 0017). Later tools hold people who may
have none: a donor who sends a cheque, a member who pays in cash. A gift from
such a donor could only be recorded with nobody named, and could not carry Gift
Aid ([ADR 0075](0075-supporters-gifts-and-gift-aid.md)). A member's list could
not be brought in whole.

The address also does work. It is how two records for one person are found, how
a person is written to, and what they sign in with.

## Options considered

1. **Leave it required.** Staff then make addresses up, and Fairfold writes to
   them.
2. **A placeholder address made by Fairfold.** Nothing else changes, but every
   screen, export and email has to know the placeholder and hide it, and one
   that forgets shows it or sends to it.
3. **Let the address be empty.** The code that assumed one has to say what it
   does without. The type checker finds each place.

## Decision

Option 3 (migration 0463).

- A person has an email address, or a last name and no account. The database
  holds to that.
- Staff leave the address empty when they add someone, or bring them in from a
  file. The screens say that nobody is emailed without one.
- An address can be added later, once, by anyone who may change records. After
  that it is the person's own, as it always was. The API's database role cannot
  replace one.
- Nothing is sent to someone with no address. The one check that every message
  passes already refused a person with no contact point (ADR 0033). A thank-you
  letter is offered for printing.
- Where either of two people has no address, a similar name is a possible
  duplicate, and staff decide. Two people who each have one are told apart by
  it, as before.
- A file never adds somebody by name alone without being told to. A gift whose
  donor has no address stays with nobody named until staff choose to add them,
  because a bank writes names its own way. A list of members is a list of
  people, so each is added, unless others on the record have the same name.

## Consequences

- `email` can be `null` in the API's answers about people. A program that reads
  them has to allow for it once an organisation adds such a person.
- Someone with no address who later signs up on the portal starts a second
  record. Staff merge the two in CRM.
- Without an address, a duplicate is easier to make and harder to spot.
- Case Management keeps its own record of a client (ADR 0081). Its other reason
  stands: who is a client is not for everyone who can read CRM.
