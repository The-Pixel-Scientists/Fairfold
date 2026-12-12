# Fairfold Payments

**Part of v1.0, planned for 8 January 2027.** Its first version is in the
repository and on the demo, on synthetic data only. Agreements, conditions,
variations and closeout follow in v0.5.0.

Approved grant payments, sent through the funder's own bank. It will not hold
a ledger, card details or anyone's money
([ADR 0041](../../docs/adr/0041-money-and-the-finance-boundary.md)).

## What the first version includes

- Payee bank details, entered by one person and approved by another who
  records how they checked them with the payee. Approved details wait three
  working days before payments use them. Only the last four digits of an
  account number are shown; seeing the whole details is its own permission,
  and each look is audited.
- Payment requests from other tools. Grants sends an instalment of an award
  and reads back when it was paid.
- Payment runs: one person makes a run, others approve it, and only then can
  its payment file be released for the bank. The file is made at each
  download and kept nowhere; its SHA-256 stays on the run.
- How many approvers each step needs, set by the organisation under Settings,
  Approvals. Each ships at two and may go down to one, where the person who
  asked still cannot approve.

It needs a key to seal bank details, `TPS_BANK_DETAILS_SECRET`
(`secrets.bankDetailsSecret` in the Helm chart). Without it the tool keeps
and shows no bank details and releases no payment file.

## What comes later

- Agreements and conditions, variations and closeout for an award.
- A link to the funder's accounting system, and money owed to the funder.
- Confirmation of Payee, once a provider is connected.
- Erasure and subject access for the tool's own records.

Like every Fairfold tool, Fairfold Payments works on its own or alongside
the others. It runs on the shared platform: accounts and permissions, an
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
