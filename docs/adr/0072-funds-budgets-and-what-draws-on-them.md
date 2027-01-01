# ADR 0072: Funds, budgets and what draws on them

- **Status:** accepted
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner
- **Amended by:** [ADR 0102](0102-income-and-what-is-left-in-a-fund.md), which
  adds income and what is left in a fund
- **Builds on:** [ADR 0041](0041-money-and-the-finance-boundary.md),
  [ADR 0038](0038-workflow-and-approvals.md) and
  [ADR 0016](0016-modular-suite-and-shared-warehouse.md)

## Context

A charity must be able to show that money given for one purpose was spent on
it. Its accounts package proves that after the event, from the payments. What
a grants team lacks is the view before the event: how much of the coast fund
is already promised, whether an award would take it past its budget, and
whether the last instalment falls after the day the donor said the money must
be spent. Most keep that in a spreadsheet beside the grants system.

Fairfold already knows the awards and their payment schedules. Fund
Accounting (`funds`) adds which fund each one draws on, and a budget to
compare it with.

ADR 0041 sets the limit: the customer's accounts package is the book of
record, and Fairfold is never a ledger. So this tool must hold no balance of
a fund, no income and no journals, and nothing in it may be mistaken for
them.

## Options considered

1. **Post each payment to a fund as an entry, and add the entries up.** This
   is a ledger in all but name. It would need corrections, reversals and a
   reconciliation with the real one.
2. **One fund for each award.** Simple, but charities often split an award
   between a restricted gift and general funds, and would be back to a
   spreadsheet for those.
3. **Record what draws on what, and work every figure out when it is read.**
   A budget is an amount someone set. Spent and promised come from the
   awards and payments that exist. There is nothing to correct, because
   nothing is copied.

## Decision

Option 3.

### Funds and their types

- Each organisation names its own **types** of fund ("Named fund",
  "Appeal"). Each type has one of four **treatments**: unrestricted,
  designated, restricted or endowment, the kinds in the charities SORP. The
  rules and warnings go by the treatment, and never by a type's name.
- Types are kept in the module's settings. A type can be renamed or archived.
  Its key never changes and it is never removed, so an old fund keeps its
  meaning.
- A fund may say what it is limited to: uses (grants, the charity's own
  activities, support costs), programmes, and a first and last day to spend.
  The donor is a party on the shared record, so there is no second list of
  donors.

### Budgets

- A **period** is a stretch of time the organisation names, usually its
  financial year. Two periods never share a day. A closed period's budgets
  cannot change.
- A budget belongs to one fund in one period. Its amount now is the amount
  set, plus and minus the moves that were approved. No total is stored.
- Money paid counts in the period of the day it was paid, and money promised
  in the period of the day it is due. Money promised with no date is in no
  period, and is shown on its own.

### What draws on a fund

- An award draws on one or more funds, by amount. The amounts may add up to
  less than the award while it is being worked out, but never to more.
- Each payment is shared between the award's funds in proportion. The parts
  are whole pence and add up to the payment exactly: each part is rounded
  against the running total, so nothing is lost or made. A payment may be
  given funds of its own, which must add up to it.
- Where the funds cover only part of an award, they cover what has been paid
  first, then what is due soonest, and the rest has no fund. So raising an
  award leaves what a fund has spent as it was.
- Only an award that has been released is shown, so this tool cannot be used
  to learn of a decision early. A closed award counts for what was paid.
  A repayment is taken off what was spent.
- The link is kept as a source (module, kind and id). Activities will draw on
  funds in the same way, and neither tool reads the other's tables.

### Warnings, not blocks

An award that breaks one of a fund's limits, or takes it over its budget, is
not refused. Donors agree exceptions, and the system cannot know. Whoever
chooses the funds is shown what is wrong and must say why they are going
ahead. The warning and the reason stay on the record. A server that refused
would teach people to record the wrong fund.

### Moves between budgets

A move goes through the approval engine. One person asks and says why, and
someone else approves after confirming it is them. It ships with one approver,
and the organisation may ask for more. The approver is told when money leaves
a restricted or endowment fund, or would leave the fund short. Fairfold does
not decide whether the donor or the law allows it. An approved move changes
two budgets. It moves nothing at the bank, and the accounts package needs its
own journal, which the screens say.

### Personal data

A donor can be a person, so subject access gives them the funds recorded as
theirs, and erasure and a merge of two records both reach the link. What the
donor asked for is free text classed as internal: the form asks people to
leave names out, and it never goes to the warehouse. The audit log keeps ids
and the fields that changed, not their words.

## Consequences

- The figures are always as true as the awards and payments beneath them, and
  there is nothing to reconcile inside Fairfold. They are not the fund
  balances in the statutory accounts: income, investment gains and costs paid
  outside Fairfold are not here. The landing page says so.
- Every read works the figures out again. A list of funds reads the periods,
  budgets, allocations and payments of the whole organisation once. With the
  demo's 631 awards it is quick. An organisation with hundreds of thousands
  of payments would need the sums done in the database.
- Payments and the accounts link can send a fund's code with each payment,
  since a payment's funds are known.
- If an award's amount changes, its funds may no longer add up. Fairfold
  lists the award to be put right and does not adjust the funds itself.
