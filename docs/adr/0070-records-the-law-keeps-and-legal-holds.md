# ADR 0070: Records the law says to keep, legal holds, and requests from the portal

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

[ADR 0027](0027-erasure-across-modules-and-audit.md) erases a person in every
module and left one thing undecided: what happens to a record another law
says to keep, and to a person whose records a claim or an investigation
needs. Until now staff were told to decline that part of a request outside
the system (#398). Three gaps go together:

- **Retention that overrides erasure.** UK GDPR Article 17(3) takes a record
  out of the right to erasure where another law obliges the funder to keep
  it. Payments already keeps bank details a payment used
  ([ADR 0043](0043-payee-bank-details-and-payment-controls.md)), but nothing tells
  the person who presses the button, or the person who asked. Gift Aid
  declarations will need the same.
- **How long Data Protection keeps its own records.** Requests and breaches
  were kept for as long as the tenant lasts.
- **How a request arrives.** Staff typed each one in, and recorded a check of
  who the person is that Fairfold could not see.

What the law says, read on 22 December 2026:

| Record | How long | Source |
| --- | --- | --- |
| A charity's accounting records | At least 6 years from the end of the financial year they were made in | [Charities Act 2011, section 131](https://www.legislation.gov.uk/ukpga/2011/25/section/131) |
| A Gift Aid declaration | 6 years after the most recent donation the charity claimed Gift Aid on | [HMRC, Gift Aid declarations](https://www.gov.uk/claim-gift-aid/gift-aid-declarations) |
| A rights request, or a personal data breach | No period found in statute. Article 33(5) says to document every breach, and Article 5(2) to be able to show compliance | UK GDPR |

The last row matters: the six years this ADR gives privacy records is a
judgement, from the six years in which a claim can usually be brought, and
not a rule. The funder's own adviser should confirm it. The guides say so.

## Options considered

What to do about a record that must stay:

1. **Refuse the whole erasure.** Simple, and wrong: one old payment would keep
   everything else about the person for seven years.
2. **Erase the rest, keep the record, and say what was kept.**
3. **Let staff choose which records to keep.** Every choice would need a
   reason checked by somebody, and the easy choice is to keep too much.

Who can say a person must not be erased:

4. **A flag on the person's record.** Everyone who opens the record would see
   that there is a claim.
5. **A hold of its own, in Data Protection,** with a reason, a date to look at
   it again and its own permission.

How a request from the portal is checked:

6. **Ask for identity documents.** Collects more personal data to protect
   personal data. The ICO asks for a check that is reasonable and in
   proportion.
7. **A recent sign-in.** The person proves they hold the account the data is
   about, as they do for any sensitive step.

## Decision

Options 2, 5 and 7.

### What an erasure keeps

- `keepBases` in `packages/domain/src/platform/subject-access/keep.ts` is a
  closed list. Each basis names what stays, the law or guidance, and why, in
  words staff can pass on. Adding one is a change to that file, in review. A
  module cannot invent its own, and a tenant cannot add one: "we would like
  to keep it" is not a basis.
- A module's `ErasureContribution` may give `kept(tx, partyIds)`: for each
  table, the basis, how many rows, and the day the last of them may go, or
  null while that is not yet known (a payment not yet made). It returns
  counts and dates, never values.
- `GET /console/rights-requests/:requestId/erasure-preview` shows that before
  anyone erases, and after. The module's `erase` still decides what goes; the
  database still refuses to delete what must stay, as ADR 0043 has it.
- The first bases: `payment_records` (Payments, seven years from the last
  payment, which covers six from the end of any financial year),
  `gift_aid_records` (for Fundraising) and `request_records` (the request
  itself: its kind, dates and outcome, with what the person wrote cleared).
- A module that keeps a row for a time stores the day it may go, or works it
  out from a date it already has, and gives the deletion to
  `app.apply_retention()`. A migration that adds a target must restate every
  target already there, because it replaces the function.

### Legal holds

- `privacy.legal_hold` holds one person, with a reason, a few words and a date
  to look at it again. `privacy.holds.manage` does all of it. Only
  administrators have it to begin with. The person's record says nothing of
  the hold.
- While one is open, asking for an erasure answers 409, whichever screen it
  starts from. The erasure job asks again as it starts, and fails without
  changing a row if a hold was placed in between. Both sides take the same
  lock on the person, so a hold and an erasure cannot cross.
- The retention sweep leaves the person's closed rights requests and form
  responses alone, and Recruitment's own sweep leaves their job applications.
  A module that deletes people's records on a clock of its own takes the same
  check, `privacyHold`, from the API. The sweep does not stop the sweep of import rows, which hold a
  copy of what the person's record already has, or of the audit log.
- Passing the review date does nothing but show on the overview. Somebody
  lifts a hold, and a lifted one stays lifted. Nothing is erased by lifting.
- A hold follows its person through a merge.
- A hold does not stop a subject access request, and the person sees that
  there is one. If telling them would harm the matter, staff leave it out of
  what they send, as the guide says.

### How long privacy records are kept

- Two new retention policies, each 2,190 days unless the tenant sets its own,
  and never under 365: `privacy_rights_request` (a closed request with its
  tasks, clock, messages and reminders, and a lifted hold) and
  `privacy_breach` (a breach with its assessments, from its last change).
- An open request, an open hold and a request about someone on hold never go.
- Impact assessments and records of processing stay for the tenant's life.
  They describe how the organisation works today, are reviewed rather than
  finished with, and name no one the data is about.

### Requests from the portal

- Anyone who may sign in to the portal may ask about themselves, and nobody
  else: the server takes the person from the session. It asks for a recent
  sign-in first, and records the check as passed. The tenant may ask for its
  own check as well, in which case the request starts unchecked and cannot
  start an export or an erasure until staff record one.
- The clock starts on the day it is sent. One open request of each kind is
  taken from a person at a time.
- The person and staff can write to each other on the request. The emails say
  a message is waiting and never what it says. The person is never told which
  member of staff wrote.
- It is on from the start, because the right does not depend on a setting. A
  tenant can switch it off, and the page then says to ask another way.
- `privacy.requests.send` is a portal permission every applicant and trustee
  has. The export still goes to the member of staff who made it, who checks
  it for other people's details before sending it on.
- Since migration 0467 staff can hand the checked file over on the request. It
  is a file they choose and say they have read, never the export passed
  straight through, because only a person can tell what in it is about somebody
  else. The person confirms their sign-in again before each download. The file
  is a second copy, so it goes after 90 days, before the request does, unless
  the person is on hold.

## Consequences

- Staff see what stays and why before they press the button, and can tell the
  person, which Article 12(4) expects.
- Holding a person needs somebody to remember to place the hold. Fairfold
  cannot know there is a claim.
- A payment in a run that was cancelled leaves its bank details with no end
  date, so they stay until someone sorts out the payment.
- A tenant that wants privacy records for more or less than six years changes
  it under Settings, Data retention, from a year upwards.
- Erasure now refuses in one more case, so a script that starts erasures must
  handle a 409.
