# Organisation Profile

**First version, new in v1.0.** An organisation gives its details, people,
policies, accounts and bank evidence once, and reuses them with every funder
it applies to. It decides what each funder sees, approves each share, and can
stop later ones.

Like every Fairfold tool, Organisation Profile works on its own or alongside
the others. It runs on the shared platform: accounts and permissions, an audit
log, the shared record of organisations and people, and the data warehouse.
See the [project README](../../README.md) for the whole suite and what is
built today.

Code name: `passport`.

## Two sides

A charity keeps its profile in a workspace of its own, which the operator
makes as they make a funder's. A funder asks for profiles from its workspace.
Any workspace can do both. The only things that cross between the two are four
database functions, each read line by line
([ADR 0084](../../docs/adr/0084-organisation-profiles-and-sharing.md)).

## What is built

For the organisation:

- **The profile.** What the organisation is and does, how to reach it, who its
  trustees and people are, its income, spending, reserves and staff year by
  year, evidence of its bank accounts, and any extra details it wants to keep
  in its own words. Names come from the shared record of people.
- **Bank evidence, not bank details.** The name on the account, the bank and
  the last four digits, with a statement behind them. The full number has no
  field here and is never shared.
- **Documents with versions.** Each has a kind, a date it was approved and a
  date it runs out. A new version replaces the last, which is kept. The kinds,
  how long each lasts and how early to remind are the organisation's own, with
  thirteen to start from.
- **Reminders by email** before a document runs out and on the day it does, to
  the people who keep the profile.
- **What needs doing.** The landing page lists requests to answer, documents
  that have run out or will soon, and what funders usually ask for that is
  missing. Home shows the first two.
- **Shares.** A code from a funder opens its request. A keeper chooses which
  parts and documents go, and the page shows exactly what the funder will
  read. An approver signs in again and approves, or says no.
- **Funders.** Everyone the organisation has shared with, and a way to stop a
  funder asking again.

For the funder:

- **Requests**, for an application or on their own, from sets of questions the
  funder writes. Each gives a code that is shown once and works once.
- **Codes from the application.** A funder can offer one set of questions to
  applicants, who get the code on their own application in the portal. The
  request is the same one staff would make, and shows beside the application.
- **A copy that never changes.** What was approved, on the day it was
  approved, with its own copies of the files. It shows on the organisation in
  CRM and on the application in Grants.
- **Asking again** without a code, until the organisation stops it.

Both sides have a history on each record, and send counts, dates and statuses
to the data warehouse
([data contracts](../insight/docs/data-contracts.md)). What a profile says, a
document's title and people's names never go.

## What is not built yet

- A sign-up page for charities. The operator makes each workspace.
- Sharing between two installs of Fairfold. Both sides must be on the same one.
- Filling in an application's answers from a profile. The funder reads the
  copy beside the application.
- Looking up a charity or company number to fill in the profile.

## Switching it on

No tenant has Organisation Profile unless a tenant admin switches it on under
Settings, Modules
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)). Switching it off
keeps its data. While either side has it off, nothing is shared.

## Who can do what

| Permission                 | What it allows                                                                | Roles that have it by default                          |
| -------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------ |
| `passport.profile.read`    | Read the profile, its documents and what was shared                           | Tenant admin, programme manager                        |
| `passport.profile.manage`  | Keep the profile, open a code, choose what goes                               | Tenant admin                                           |
| `passport.shares.approve`  | Approve or refuse a share, stop a funder. Approving asks for a recent sign-in | Tenant admin                                           |
| `passport.settings.manage` | Set the kinds of document                                                     | Tenant admin                                           |
| `passport.requests.manage` | Ask organisations, and write the sets of questions                            | Tenant admin, programme manager, due diligence officer |
| `passport.received.read`   | Read the profiles received                                                    | Tenant admin, programme manager, due diligence officer |
| `passport.requests.open`   | Get a code for one's own application                                          | Applicant                                              |

## People and their rights

Each side answers for its own copy, as separate controllers.

- **Subject access.** An export from the organisation's workspace has the
  person's place in the profile and every share that named them. An export from
  the funder's has each copy where a member matched the name to that person.
- **Erasure.** The person goes from the profile, and their name from the
  organisation's record of what it shared. The funder's copy is the funder's
  to answer for: erasing a matched person there clears the name. Erasing an
  organisation there clears its contact details, bank details, extra answers
  and every name in the copy, and cancels a request it has not answered.
- **Merging.** Places in the profile, shares and matches move to the surviving
  record, and so do requests when two organisations are merged.

## What belongs to this module

| What                     | Where                                                 |
| ------------------------ | ----------------------------------------------------- |
| Database schema          | `passport`                                            |
| Migrations               | `packages/db/migrations/NNNN_passport_<description>/` |
| Field classification     | `packages/db/classification/passport.ts`              |
| Generated database types | `packages/db/src/generated/passport.ts`               |
| Published contracts      | `modules/passport/src/contracts/`                     |
| Routes and services      | `modules/passport/src/server/`                        |
| Staff screens            | `modules/passport/src/console/`                       |
| The applicant's part     | `apps/portal/src/apply/ProfileShare.tsx`              |
| Admin guide              | `docs/admin/organisation-profile.md`                  |

Its entry points, `@pixel-scientists/passport/contracts`, `/server`,
`/console` and `/portal`, follow the same import rules as every module's (see
the [party module](../party/README.md#entry-points)), and `pnpm check`
enforces them.
