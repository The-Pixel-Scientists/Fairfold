# Fund Accounting

**First version, planned for v1.1.** It is on the demo, on synthetic data
only.

What each restricted, designated and general fund has to spend, what is spent
and promised from it, and what is free, before the money goes out rather than
after the year end.

It is not a ledger. It holds no income, no fund balances and nobody's money:
the organisation's accounts package stays the book of record
([ADR 0041](../../docs/adr/0041-money-and-the-finance-boundary.md)). The
figures come from the awards, projects and payments already in Fairfold
([ADR 0072](../../docs/adr/0072-funds-budgets-and-what-draws-on-them.md)).

## What it does

- **Funds**, each with a type in the organisation's own words, a code from
  its accounts, a donor from the shared record, what the donor asked for, and
  limits on what it may pay for, for which programmes and by when.
- **Budgets** for each fund in each period, beside what is spent, promised
  and free, and the period before.
- **What draws on each fund.** One award, or one project in Activities, can
  draw on several funds. Its
  payments are shared between them in proportion, to the penny, and any
  payment can have funds of its own.
- **Warnings** when an award goes past a fund's budget, its last day, its
  programmes or what it may pay for. Nothing is blocked. Whoever goes ahead
  says why, and both stay on the record.
- **Moves between budgets**, asked for by one person and approved by another,
  with a warning when money leaves a restricted fund.
- **A landing page** that says which funds are over, which awards have no
  fund, which moves are waiting and which funds must soon be spent.
- **A download** of a period's budgets as CSV, a history of every change to a
  fund, and tasks on it.

The [guide to funds and budgets](../../docs/admin/funds.md) explains how to set it up and use it.

## What it does not do yet

- It sends nothing to an accounts package itself. The link in Payments sends
  each payment to its fund's account. Moves between budgets are not sent.
- It does not hold a fund's income or its balance in the accounts, by design.
- A fund has one currency, and awards and projects in another cannot draw on
  it.
- A budget is one amount for a period, not split into months or headings.

Like every Fairfold tool, Fund Accounting works on its own or alongside
the others, but it has little to show without awards from Grants. It runs on
the shared platform: accounts and permissions, an audit log, the shared
record of organisations and people, and the data warehouse. See the
[project README](../../README.md) for the whole suite and what is built today.

Code name: `funds`.

## Who does what

Each duty is its own permission, and no code checks a role's name. Two roles
ship, and an organisation can change them or make its own:

| Role                          | What it allows                                                                           |
| ----------------------------- | ---------------------------------------------------------------------------------------- |
| Look after funds and budgets  | Add and change funds, periods and budgets, choose each award's funds, and ask for a move |
| Approve moves between budgets | See funds, and approve or reject a move someone else asked for                           |

Administrators can do what the first role does. Programme managers can see funds
and choose each award's. Analysts can see them.

## Switching it on

No tenant has the tool unless a tenant admin switches it on
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)). Switching it off
keeps its data, which returns when it is switched back on.

## What belongs to this module

| What                     | Where                                              |
| ------------------------ | -------------------------------------------------- |
| Database schema          | `funds`                                            |
| Migrations               | `packages/db/migrations/NNNN_funds_<description>/` |
| Field classification     | `packages/db/classification/funds.ts`              |
| Generated database types | `packages/db/src/generated/funds.ts`               |
| Published contracts      | `modules/funds/src/contracts/`                     |
| Routes and services      | `modules/funds/src/server/`                        |
| Staff screens            | `modules/funds/src/console/`                       |
