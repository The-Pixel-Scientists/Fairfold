# ADR 0121: Agreements signed by several people

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

A grantee accepts its grant agreement in the portal: one person ticks a box and
presses a button (migration 0215). Until they do, none of the grant's payments
goes to be paid. Many funders ask for two signatures, such as a chair and a
treasurer or any two trustees, and today they collect the second one outside
Fairfold.

[ADR 0040](0040-esignature-and-document-generation.md) says we will not build an
e-signature engine, and chooses a service for documents that need sealing and
evidence. That still stands. What is missing here is smaller: the acceptance we
already take, from more than one person.

## Options considered

1. **Wait for a signing service.** It gives a sealed PDF and a certificate. It
   also adds a service to run, and most small funders do not ask for one.
2. **Email a signing link to anybody.** Nobody needs an account. Whoever holds
   the link signs, so it proves little about who did.
3. **Each person accepts in the portal, signed in as themselves.** Colleagues
   on an application already have their own sign-in (#242), and the applicant
   already says which of them may speak for the organisation.

## Decision

Option 3.

- An agreement says how many people sign it, from one to ten, set while it is a
  draft. A new one takes the organisation's own number, which is one until it is
  changed. A grant to one person always takes one.
- Those who may sign are the applicant and the colleagues they let submit. Each
  gives their role at the organisation, and nobody counts twice.
- The agreement stays offered until enough have signed. The last signature
  accepts it. Payments, variations and closeout already wait for that state, so
  none of them changes.
- **A signature is given to what the signer read.** The database hashes the
  terms, the award, its dates, its payments and its conditions, and keeps the
  hash with the signature. A payment includes what it depends on. A condition
  includes the payment it holds back and the report that meets it, with the day that
  report is due, because each decides when money moves. Days can pass between two signatures. If any of those
  changes in between, the signatures already given stop counting and those people
  are asked again. The portal sends back the hash of the page it showed, so
  nobody signs a version they have not seen.
- Taking an offer back ends the signatures given to it. Signatures that ended,
  either way, stay on the record and are shown apart from the ones that count.
- **People are told.** A change that ends signatures sends everybody on the
  application one message, as does a change to the conditions after acceptance.
  Whoever offered the agreement is emailed when it is accepted.
- **What was signed is kept.** The signature holds the signer's name as it was that
  day, because people can change their name later. When the last person signs, the
  agreement keeps what the hash was made from. Staff can still change a condition
  after that, as they could before, so both sides are shown that the conditions
  changed, which ones were signed and what each held back.
  The ids of the payments and reports are kept beside it, outside the hash
  (migration 0567), so a variation that renumbers the payments does not read as a
  change to the conditions.
- **The organisation's name is not in the hash.** The page shows it as it is now. The
  terms are what was signed, so terms that must bind one named body should name it.
- The database does the counting. It refuses to accept an agreement that needs
  more than one signature without them, whoever asks.
- One signature is kept too, but an agreement that needs one can be accepted
  without a row for it. Every agreement accepted before this was, and the API's
  previous version goes on working while this one is brought in.

## Consequences

- This is a record that named, signed-in people agreed to exact wording on a day.
  It is not a sealed document, and it cannot do what a deed or a witness needs.
  The guide says so.
- Every signer needs an account. A trustee who will not have one signs outside
  Fairfold, and staff ask for one fewer signature.
- Two signers are two accounts with two confirmed email addresses. The applicant
  chooses them, and nothing checks the role they give.
- Erasing a person clears their name and role and keeps the signature. Merging two
  people is refused where both signed the same agreement, because it would leave
  the agreement a signature short.
- A page for people with no account, and a place to file a signed paper copy, can
  follow if funders ask for them.
