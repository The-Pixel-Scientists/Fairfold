# ADR 0052: Post-award, payment requests and the first release of Payments

- **Status:** proposed; builds on [ADR 0041](0041-money-and-the-finance-boundary.md)
  and [ADR 0043](0043-payee-bank-details-and-payment-controls.md), and
  amends ADR 0043's payment file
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
  server contract, passed in by the API as every cross-module call is, and
  keeps only the id it gets back.
- With Payments off, v0.3.0 works as it does today: staff type in the date
  an instalment was paid. With Payments on, a named member sends an
  instalment to Payments, and its paid date then comes from the run that
  paid it.

### The award and its instalments

- The award stays the application's accepted decision, and its instalments
  stay `grants.payment`. No second award record is added until variations
  need one.
- An instalment that has been sent to Payments is fixed: the schedule can
  still be replaced around it, but that row cannot change or go until its
  request is cancelled. The database refuses its deletion.

### Payment requests

- A payment request names the payee (a party), a positive amount with its
  currency (ADR 0041), the date it is due, and its source: the module, the
  kind of record and its id. It holds no free text.
- A request is made once for each source: asking again for the same source
  returns the same request ([ADR 0028](0028-idempotency-keys.md)).
- A request is `requested`, then `in_run` while a run holds it, then `paid`
  or `cancelled`. Only the asking module cancels it, and only while no run
  holds it.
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
  workflow, as ADR 0038 allows. Whether it may go below two is Aaron's
  open decision; until he answers, two is the floor, as ADR 0041 and ADR
  0043 say. Tiers by amount wait for `governance`'s delegated authority
  matrix, which will only ever narrow who may approve.
- The approve button lives in the platform's approvals inbox. `finance`
  checks ADR 0043's separation rules again when a run is released, in the
  server and in the database, since the release is the action that uses
  the approval.

### Bank details in the first release

- As ADR 0043 decides: versions that never change, application-level
  AES-256-GCM under a key from a mounted secret of its own
  (`TPS_BANK_DETAILS_SECRET`), last four digits and a per-tenant HMAC kept
  beside the ciphertext, reveal with step-up and an audit event.
- Without the secret, the bank details routes answer that Payments is not
  set up, and nothing else in the service changes.
- **Cooling-off is a time on the row, not a job.** The second approval sets
  the time the version becomes payable: three working days later, counting
  Monday to Friday. Bank holidays are not counted yet, so the period is
  never shorter than ADR 0043's minimum. Whether a version is active is
  read from that time, so nothing runs on a timer.
- **Confirmation of Payee** has its result column and codes from the start.
  Every version reads `not_checked` until a provider is chosen and
  contracted; the adapter and a fake provider come with that task.
- Staff enter bank details in the console first. The payee entering their
  own through the portal follows, under the same approval.

### The payment file (amends ADR 0043)

- A payment file comes first; payment initiation through a regulated
  provider comes later.
- The first format is a generic bulk payment file in CSV: sort code,
  account number, account name, amount in pounds and pence, and a
  reference. Formats for particular banks are added as templates the
  organisation chooses, never as code paths for one customer.
- **The file is made when it is downloaded and is never stored.** ADR 0043
  kept it for 24 hours for the member who released it. Instead, releasing
  an approved run, with step-up, returns the file in the response, and the
  audit event holds its SHA-256. A second download needs a second release,
  which is audited too. So no copy of the file exists in storage, backups
  or a queue.
- Recording a run as paid is a named action by a member who holds the
  release permission. It sets the paid date on each request, and the asking
  module reads it back.

### Order of the build

Nothing is cut. The order is: the module, its permissions and roles; bank
details; payment requests and runs; sending instalments from `grants`; the
console screens; then agreements and conditions, variations and closeout,
the ledger connector (Xero first), money owed back on recoverable grants,
and the portal screens.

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
