# Fairfold Payments

**Planned for launch in 2027.** The tool is registered with the platform, with
its permissions and default roles; its schema, routes and screens are being
built.

Approved grant payments and money owed, sent through the funder's own bank
and into its accounting system. It will not hold a ledger, card details or
anyone's money ([ADR 0041](../../docs/adr/0041-money-and-the-finance-boundary.md)).

Like every Fairfold tool, Fairfold Payments will work on its own or alongside
the others. It will run on the shared platform: accounts and permissions, an
audit log, the shared record of organisations and people, and the data
warehouse. See the [project README](../../README.md) for the whole suite and
what is built today.

Code name: `finance`.

## Who does what

Each duty is its own permission, and no code checks a role's name
([ADR 0052](../../docs/adr/0052-post-award-and-payment-requests.md)). Three
default roles group them, and a member may hold any mix:

| Role             | What it allows                                                              |
| ---------------- | --------------------------------------------------------------------------- |
| Prepare payments | Enter changes to bank details and make payment runs                         |
| Approve payments | Approve changes to bank details and payment runs, and see full bank details |
| Release payments | Download an approved run's payment file and record it paid                  |

Whoever enters a change can never approve it, and whoever makes a run can
never approve it, whatever roles they hold
([ADR 0043](../../docs/adr/0043-payee-bank-details-and-payment-controls.md)).

## Switching it on

No tenant has the tool unless a tenant admin switches it on
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)). Switching it off
keeps its data, which returns when it is switched back on.

## What belongs to this module

| What                             | Where                                                |
| -------------------------------- | ---------------------------------------------------- |
| Database schema                  | `finance`                                            |
| Migrations                       | `packages/db/migrations/NNNN_finance_<description>/` |
| Field classification             | `packages/db/classification/finance.ts`              |
| Generated database types         | `packages/db/src/generated/finance.ts`               |
| Published contracts              | `modules/finance/src/contracts/`                     |
| Routes and services              | `modules/finance/src/server/`                        |
| Staff screens                    | `modules/finance/src/console/`                       |
| Applicant and respondent screens | `modules/finance/src/portal/`                        |
| Guides                           | `modules/finance/docs/`                              |
