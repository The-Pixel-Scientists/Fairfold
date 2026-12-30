# Activities

**First version, new in v1.0.** It has been tested on synthetic data only.

The work a charity does itself, beside the grants it makes: projects and what
they cost, what is bought, the contracts signed and the help given to
grantees. One report puts that work and the grants under the same headings,
in the terms of the charities SORP.

It is not a purchase ledger. It keeps no invoices and pays nobody: the
organisation's accounts package stays the book of record
([ADR 0041](../../docs/adr/0041-money-and-the-finance-boundary.md)). How it
works, and why, is in
[ADR 0074](../../docs/adr/0074-a-charitys-own-work-beside-its-grants.md).

## What it does

- **Projects** with a kind and a stage in the organisation's own words, a
  lead, a team, partners from the shared record, milestones, documents, tasks
  and a history.
- **Budgets** by cost category, beside what is spent, what contracts have
  agreed and what is left, and spending month by month.
- **Buying.** The organisation's rules say how many quotes are expected at
  each amount and whether someone else approves the supplier. Whoever asks
  cannot approve.
- **Warnings** when there are too few quotes, a supplier was cheaper, a quote
  has run out or a contract goes past what was approved or budgeted. Nothing is
  blocked. Whoever goes ahead says why, and both stay on the record.
- **Contracts** with their dates, the last day to give notice and their
  payments. With Payments on, a payment is asked for there and goes through its
  approvals.
- **Help given to grantees**, on their grant's page too.
- **Outcomes** reported against the same frameworks in Impact as the grants.
- **The report on charitable activities** for a financial year: work done
  directly, grants to organisations and to people, support costs and the year
  before, with a CSV download.
- **A landing page** that says which projects are over budget, which
  milestones and payments are late, which purchases wait for approval and
  which contracts end soon.

The [guide to projects, buying and contracts](../../docs/admin/activities.md)
explains how to set it up and use it.

## What it does not do yet

- It keeps no invoices, orders or goods received, by design.
- It has no timesheets. Staff time is a cost somebody records.
- A project has one currency, and the report counts the organisation's own
  currency only. Others are listed beneath it.
- Suppliers cannot send quotes in themselves, and a tender is not scored
  here.
- Agree the headings of the report with your accountant before you rely on them.

Like every Fairfold tool, Activities works on its own or alongside the
others. Grants, Payments, Impact and Fund Accounting each add a part when they
are switched on. It runs on the shared platform: accounts and permissions, an
audit log, the shared record of organisations and people, and the data
warehouse. See the [project README](../../README.md) for the whole suite and
what is built today.

Code name: `dca`.

## Who does what

Each duty is its own permission, and no code checks a role's name. Two roles
ship, and an organisation can change them or make its own:

| Role                    | What it allows                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------- |
| Run projects and buying | Run projects, buy for them, look after contracts, record help to grantees, and change the settings   |
| Approve purchases       | See Activities, and approve or reject a supplier someone else put forward                            |

Administrators can do what the first role does. Programme managers can too,
apart from the settings. Analysts can see everything.

## Switching it on

No tenant has the tool unless a tenant admin switches it on
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)). Switching it off
keeps its data, which returns when it is switched back on.

## What belongs to this module

| What                     | Where                                            |
| ------------------------ | ------------------------------------------------ |
| Database schema          | `dca`                                            |
| Migrations               | `packages/db/migrations/NNNN_dca_<description>/` |
| Field classification     | `packages/db/classification/dca.ts`              |
| Generated database types | `packages/db/src/generated/dca.ts`               |
| Published contracts      | `modules/dca/src/contracts/`                     |
| Routes and services      | `modules/dca/src/server/`                        |
| Staff screens            | `modules/dca/src/console/`                       |
