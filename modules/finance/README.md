# Payments

**Part of v1.0**, with agreements, conditions, variations and closeout, and on
the demo.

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
  download and kept nowhere; its SHA-256 stays on the run. Whoever makes a run
  can leave payments out of it, and can take one out of a draft until it is
  sent for approval; a payment left out waits for another run.
- How many approvers each step needs, set by the organisation under Settings,
  Approvals. Each ships at two and may go down to one, where the person who
  asked still cannot approve.

- Payments matched to the bank's own export: which left the account, which did
  not, and which may have left twice. The file is read in the browser and only
  the lines a person matches are sent, as a day, an amount and the payments
  ([ADR 0122](../../docs/adr/0122-matching-payments-to-the-banks-export.md)).
  It has been tested on made-up files, not a real bank's.
- Money owed back: what someone agreed to repay, the dates, what came in, who
  chased it and any write-off, which a second person approves. Nothing is ever
  added to a debt.
- A link to an accounts package: Xero, QuickBooks Online, Sage Intacct
  ([ADR 0120](../../docs/adr/0120-quickbooks-online-and-sage-intacct.md)), a file any other package can import
  ([ADR 0088](../../docs/adr/0088-a-file-any-accounts-package-can-import.md)), or
  practice accounts to try it out on.
  It lists the awards, payments, money owed, gifts and Gift Aid that are not in the accounts
  yet, sends the ones a person picks, and reads back where each stands
  ([ADR 0073](../../docs/adr/0073-accounts-link-and-money-owed.md)). The three
  adapters have been tested against stand-ins, not the packages themselves.

It needs a key to seal bank details, `TPS_BANK_DETAILS_SECRET`
(`secrets.bankDetailsSecret` in the Helm chart). Without it the tool keeps
and shows no bank details and releases no payment file. Credentials for an
accounts package are sealed under `TPS_CONNECT_SECRET`; without it only a file
or practice accounts can be linked.

## What comes later

- Confirmation of Payee, once a provider is connected.

Like every Fairfold tool, Payments works on its own or alongside
the others. It runs on the shared platform: accounts and permissions, an
audit log, the shared record of organisations and people, and the data
warehouse. See the [project README](../../README.md) for the whole suite and
what is built today.

Code name: `finance`.

## Who does what

Each duty is its own permission, and no code checks a role's name
([ADR 0052](../../docs/adr/0052-post-award-and-payment-requests.md)). Three
default roles group them, and a member may hold any mix:

| Role             | What it allows                                                                                                                          |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Prepare payments | Enter changes to bank details, make payment runs, match them to the bank, look after money owed, and send records to the accounts        |
| Approve payments | Approve changes to bank details, payment runs and write-offs, see full bank details, and set up the link to the accounts                 |
| Release payments | Download an approved run's payment file and record it paid                                                                              |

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
