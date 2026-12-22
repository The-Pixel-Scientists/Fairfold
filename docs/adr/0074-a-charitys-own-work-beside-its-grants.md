# ADR 0074: A charity's own work beside its grants

- **Status:** accepted
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner
- **Builds on:** [ADR 0041](0041-money-and-the-finance-boundary.md),
  [ADR 0038](0038-workflow-and-approvals.md),
  [ADR 0072](0072-funds-budgets-and-what-draws-on-them.md) and
  [ADR 0073](0073-accounts-link-and-money-owed.md)

## Context

Few charities only make grants. Many also run services, commission research,
hold events and help grantees with more than money. That work has a budget, a
team, suppliers and outcomes, and is usually kept in a project tool, a
contracts spreadsheet and somebody's inbox. Once a year somebody has to add
it to the grants, because a charity that reports by activity under the
charities SORP shows what each activity cost: work it did itself, grants it
made, and support costs.

Activities (`dca`, for direct charitable activities) keeps that work beside
the grants. Two limits hold. ADR 0041 says the accounts package is the book of
record, so nothing here may become a purchase ledger. And Impact already keeps
outcomes, so nothing here may keep them again.

## Options considered

1. **Treat a project as a grant the charity makes to itself.** This reuses
   every screen. But a project has no applicant, award or grantee, and each
   grant rule would need an exception. Totals of grants made would be wrong
   wherever somebody forgot to leave these out.
2. **Build a full purchase-to-pay system**: requisitions, orders, goods
   received, invoice matching. It is what a finance team would ask for, and
   accounts packages already do it. It would hold a second set of what is
   owed.
3. **Keep the project, the decision to buy and the contract here, and leave
   invoices and the ledger to the accounts package.** Every total is worked
   out when it is read.

## Decision

Option 3.

### Projects

- A project has a kind, a stage, a lead, a team, partners, milestones, a
  budget by category and documents. The kinds, stages, roles and categories
  are the organisation's own words. An entry can be archived and is never
  removed, so an old record keeps its meaning.
- What the software needs to know is kept beside the word and not read from
  it: whether a stage falls before, during or after the work, and whether a
  category is a support cost.
- Partners and suppliers are parties on the shared record. There is no second
  address book.
- A project can be closed when its contracts have ended and no purchase waits
  for approval. Nothing about it changes then, and it can be opened again.

### What a project has cost

- **Spent** is the costs recorded on it and the contract payments made.
  **Agreed** is what its contracts are worth and have not paid yet. **Left**
  is the budget less both. None of the three is stored.
- A cost is never edited. It is taken out, with who did so kept, and recorded
  again.
- A project has one currency. A contract is in its project's currency.
- A project draws on funds as an award does, through the link ADR 0072 left
  for it. Neither tool reads the other's tables.

### Buying

- An organisation's **buying rules** say, from an amount upwards, how many
  quotes are expected and whether someone else approves the supplier. Rules
  for a purchase in another currency use the organisation's recorded rate.
- Approval goes through the approval engine. Whoever asks cannot approve,
  whatever roles they hold, and the approver confirms it is them. It ships
  with one approver.
- Too few quotes, a cheaper supplier, a quote that has run out, a contract
  worth more than was approved or one that takes the project over budget are
  **warnings**. The person going ahead says why, and the warning and the
  reason stay on the record. This follows ADR 0072: a refusal teaches people
  to record something untrue.
- A quote that was put forward stays, and so do rejected requests.

### Contracts and paying them

- A contract has a value, dates, a notice period and planned payments. The
  last day to give notice is worked out, and the landing page says when it is
  near, since a contract that renews by itself is the costly one to miss.
- Where Payments is on, a planned payment can be **asked for** there. It then
  goes through the same approvals, bank detail checks and release as a grant
  payment, and Activities is told when it is paid or comes back. Nothing is
  asked for by a date passing.
- Otherwise the day it was paid is typed in. If that was a mistake it can be
  put back to planned.
- In the accounts package these payments go to an account chosen for **work
  you run yourselves**, or to their fund's account, and never to grants. A
  payment with no account chosen is held back.

### Outcomes stay in Impact

A project names the frameworks it reports against. A result in Impact may
name a project, as it may name an application, so one framework adds up what
grantees and the charity's own work achieved. Impact holds the project's id
and asks Activities for its name. Neither can read the other's tables, and
each works with the other switched off.

### The report on charitable activities

- An organisation names its **charitable activities** as its annual report
  does, and places each project and each grant programme under one.
- For a financial year the report shows, by activity: work done directly,
  grants to organisations, grants to people, support costs and the total,
  beside the year before. It downloads as CSV.
- Support costs are what projects spent under a support category, and each
  activity's part of the **shared costs** the organisation types in, such as
  audit or payroll. A shared cost is split by what each activity costs in all,
  by its direct work, by its grants, or evenly. The parts add up to the penny.
- A direct cost counts on the day it was spent, and a contract payment on the
  day it was paid or fell due. A grant counts whole in the year it was
  awarded.
- Money not placed under an activity is shown on a line of its own, with a
  link to place it. Other currencies are listed beneath and added to nothing.
- The report helps whoever prepares the accounts. It says on its face that
  the accounts package is the book of record.

### Help given to grantees

Advice, training and visits are recorded against the grantee, with the grant
or project if there is one, and the time taken. They also show on the grant's
page. No money is attached to them, because the time is already in a staff
cost.

### Personal data

A partner, a supplier or a grantee can be a person. Subject access gives them
the projects, quotes, contracts and help recorded against them. Erasure
empties the notes about them and keeps the rows, which then name nobody, as
the record of what the charity bought and did. A merge of two records moves
everything. The database refuses to write about an erased person, or to link
one. The warehouse gets amounts, dates and words from the lists, and no names
of people, notes or reasons.

## Consequences

- One report shows both halves of a charity's work, which today is a
  year-end exercise.
- An organisation without Payments, Impact, Fund Accounting or Grants can
  still use Activities. The parts that need the missing tool are not shown.
- Invoices are not kept here, so a contract payment is matched to its invoice
  in the accounts package. Its reference there can be typed in.
- Staff time is a cost somebody records. There are no timesheets and no
  payroll, which ADR 0041 rules out.
- Every read adds the figures up again. That is quick for hundreds of
  projects. An organisation with tens of thousands of costs in a year would
  need the sums done in the database.
- The report's headings follow the SORP's note on charitable activities. An
  accountant should agree them with the organisation before the first set of
  accounts drawn from it.
