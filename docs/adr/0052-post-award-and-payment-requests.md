# ADR 0052: Post-award, payment requests and the first release of Payments

- **Status:** proposed; builds on [ADR 0041](0041-money-and-the-finance-boundary.md)
  and [ADR 0043](0043-payee-bank-details-and-payment-controls.md), amends
  ADR 0043's payment file and its two-approver rule, and adds a floor to
  [ADR 0038](0038-workflow-and-approvals.md)'s approver counts
- **Date:** 2026-12-06
- **Deciders:** Aaron Gardner

## Context

Payments (`finance`) and what happens after an award are the first wave 2
tools to build. [ADR 0041](0041-money-and-the-finance-boundary.md) fixes the
money type and what `finance` will never be.
[ADR 0043](0043-payee-bank-details-and-payment-controls.md) fixes the
controls on payee bank details and payment runs.
[ADR 0038](0038-workflow-and-approvals.md) gives both their approvals, and
its engine is built (migrations 0093 to 0096) with no workflow shipped yet.

Version 0.3.0 already gives each award a budget by category and quarter
(`grants.budget_line`), a payment schedule (`grants.payment`: instalments
that are liabilities or contingent on a stated condition, each with a date
paid that staff type in) and a commitments page.

Those ADRs leave open:

- which module owns what after an award, and how one asks the other to pay;
- who does what, when funders organise finance work in very different
  ways: a two-person trust, a finance team apart from the grants team, or a
  shared service;
- what the first release pays with, before any provider is contracted.

On 6 December 2026 Aaron decided four things this ADR records: the split
between `grants` and `finance` stands, but duties must not be tied to named
roles; a payment file comes first and open banking later; two approvers
ship as a default that an organisation can change; nothing is cut from the
scope, only ordered.

## Options considered

Who owns the instalment schedule:

1. **`finance` owns everything about money,** including budgets and
   schedules. A funder without Payments switched on would lose v0.3.0's
   schedule and commitments.
2. **`grants` owns the award and its schedule; `finance` owns anything that
   touches a bank account or a ledger.** Each works without the other.

How `grants` asks for a payment:

3. **A foreign key between the two schemas.** Against
   [ADR 0016](0016-modular-suite-and-shared-warehouse.md): a module never
   reads another's tables.
4. **`finance` publishes a server contract** that takes a payment request,
   and `grants` keeps the request's id beside its own instalment.

Who may do what:

5. **Fixed finance roles checked by name.** Simple, but it bakes one
   organisation chart into the product.
6. **One permission for each duty, grouped into default roles that are
   only templates.** Separation of duties compares people, never roles.

## Decision

Options 2, 4 and 6.

### Who owns what

- `grants` owns the award and everything a grants officer manages: the
  budget, the payment schedule and its conditions, progress reports, and
  later agreements, variations and closeout.
- `finance` owns everything that touches a bank account or a ledger: payee
  bank details, payment requests, payment runs, the payment file, and later
  ledger postings and money owed back.
- Neither reads the other's tables. `grants` calls `finance`'s published
  server contract, passed in by the API as every cross-module call is. The
  instalment's own id is the request's source, so `grants` keeps only a
  mark on the instalment: who sent it and when.
- With Payments off, v0.3.0 works as it does today: staff type in the date
  an instalment was paid. With Payments on, a named member sends an
  instalment to Payments, and its paid date then comes from the run that
  paid it.

### The award and its instalments

- The award stays the application's accepted decision, and its instalments
  stay `grants.payment`. No second award record is added until variations
  need one.
- An instalment keeps its id for as long as it is on the schedule
  (migration 0146). v0.3.0 replaced every row on each save; a save now
  changes the instalments it changes and leaves the rest, so a request in
  Payments can name one.
- An instalment that has been sent to Payments is fixed: the schedule can
  still change around it, but its date, amount, basis and condition cannot
  change, and it cannot go, until it is taken back. The database refuses
  both. Its paid date is the one Payments recorded, read through the
  contract, and the commitment schedule leaves it out once it is paid.

### Payment requests

- A payment request names the payee (a party), a positive amount with its
  currency (ADR 0041), the date it is due, and its source: the module, the
  kind of record and its id. It holds no free text.
- A request is made once for each source: asking again for the same source
  returns the same request ([ADR 0028](0028-idempotency-keys.md)).
- A request is `requested`, then `in_run` while a run holds it, then `paid`
  or `cancelled`. The asking module cancels it, or a member who prepares
  payments does, and only while no run holds it. `grants` shows an
  instalment whose request was cancelled in Payments as cancelled there,
  for staff to take back or send again.
- Sending an instalment to Payments is a named action by a member who holds
  `grants.payments.request` (rule 9). A contingent instalment asks the
  member to confirm that its condition is met; nothing checks it for them.
- Any module may ask for a payment in the same way. Stipends and
  honoraria will use it.

### Duties are permissions, never roles

- Each duty has its own permission: view payees; enter a change to bank
  details; approve one; reveal full details; view payments; make a run;
  approve a run; release a run's payment file and record it paid.
- Code checks permissions and never a role's name, as everywhere else.
- Three default roles ship as templates, named for the duty and not for a
  job title: prepare payments, approve payments, release payments. A member
  may hold any mix of them, so a small funder gives one person two and a
  large one keeps them apart. Tenant-defined roles, when the platform adds
  them, regroup the same permissions with no change here.
- Separation of duties compares people: who entered a change, who approved
  it, who made a run, who approved it. ADR 0043's rules stand whatever
  roles those people hold.

### Approvals

- `finance` ships two workflows for ADR 0038's engine, its first:
  `finance.bank_details` and `finance.payment_run`. Each has one approval
  step that needs two approvers by default.
- An organisation changes the count through its own version of the
  workflow, on `PUT /console/settings/approvals` under
  `platform.settings.manage` with step-up. It may raise the count to five
  or lower it to one, and no further (Aaron, 6 December 2026). Two stays
  the default because it is what ADR 0041 and ADR 0043 describe and what an
  auditor expects; one is there for a funder too small to find a third and
  fourth person.
- For that, a shipped approval step may state `minApprovers`, a floor
  below its count. ADR 0038 let a count only rise; migration 0145 lets a
  later version go down to the floor where the first version states one.
  Only a module can state a floor: a version cannot add, move or remove it,
  and the server checks every version against the shipped workflow. A
  workflow with no floor behaves as before.
- One approver is still two people. Whoever entered a change to bank
  details cannot approve it, and whoever made a run cannot approve it. ADR
  0043's release rules stand at any count: nobody who entered a payee's
  bank details approves a run that pays them, and at least one approver of
  the run did not approve those details. So with one approver each, paying
  an account takes three people: one enters the details, one approves them,
  and a third approves the run.
- A request keeps the count it was made under (rule 7), so lowering the
  count does not settle a request already waiting.
- Tiers by amount wait for `governance`'s delegated authority matrix, which
  will only ever narrow who may approve.
- The approve and reject buttons are on Payments' own screens and routes,
  not the platform's approvals inbox: approving bank details records how
  the approver verified them, and both that and the decision must land in
  one transaction with the change of status. The inbox still lists the
  requests. `finance` checks ADR 0043's separation rules again when a run
  is released, in the server and in the database, since the release is the
  action that uses the approval.

## Consequences

- Rule 2: every `finance` table has `tenant_id`, row-level security and a
  cross-tenant denial test.
- Rule 3: a run item references the bank account version it pays by a real
  foreign key; statuses and codes are check constraints.
- Rule 5: bank detail columns are personal; requests, runs and items are
  internal and kept at least 7 years from the payment date (ADR 0041).
- Rule 9: sending an instalment, approving, releasing and recording paid
  are each a named member's action. No timer, callback or status pays.
- A funder can use the payment schedule and commitments without Payments,
  and Payments without `grants`.
- Until Confirmation of Payee is contracted, approvers rely on the
  verification they record and the reused-details check. The guides must
  say so.
- The module joins the party merge, the erasure and the subject access
  routines, since a payee is a party.
- No dependency is added.
