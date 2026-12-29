# ADR 0120: Linking to QuickBooks Online and Sage Intacct

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner
- **Builds on:** [ADR 0041](0041-money-and-the-finance-boundary.md),
  [ADR 0073](0073-accounts-link-and-money-owed.md) and
  [ADR 0088](0088-a-file-any-accounts-package-can-import.md)

## Context

ADR 0073 linked Fairfold to Xero and left other packages to adapters of their
own. ADR 0088 gave every package a file to import first. Aaron asked for Sage
Intacct and QuickBooks Online in v1.2.

Both adapters answer the interface Xero's does, and everything ADR 0073 decided
holds: a person sends each record, nothing goes twice, and what the package says
is shown and never acted on. Two things are new. QuickBooks lets an app in only
after a person has signed in, and Sage Intacct can pay bills itself.

## Options considered

For Sage Intacct:

1. **Bills, payments and invoices, as in Xero.** Each payable would then be
   worked in Intacct. But Fairfold has paid the bill already or is about to, and
   Intacct can release a payment for any open bill. The same grant could be paid
   twice. It also needs permission over payables, receivables and cash.
2. **Journal entries alone, as in a file.** One permission, and nothing there
   that can be paid. Nobody sees a grantee's balance in Intacct.

For the QuickBooks sign-in:

1. **One Fairfold app for every organisation.** The least to set up, but every
   self-hosted server would have to share our secret or send its customers
   through a server of ours.
2. **Each organisation makes an app of its own**, as it does for Xero.

For whether a package changes what the link does:

1. **Test for the package by name** where they differ.
2. **State each difference once**, as a property of the package.

## Decision

Option 2 in each.

### Sage Intacct gets journal entries

- Every record is an entry in one general ledger journal that a member
  chooses, as drafts or posted. The lines are those ADR 0088 makes for a file.
- An entry says who it is for in its description, and names no vendor or
  customer.
- Fairfold's number is the entry's reference number and is looked for before
  each create. Each create also carries an idempotency key.
- Intacct tells Fairfold neither the company's name nor its base currency. The
  name shown is the company ID. A member enters the currency.
- The bank accounts offered are the general ledger accounts behind its checking
  and savings accounts, or any asset where the user may not read those.
- Department, location, class, project and dimensions the organisation added
  can be matched to programmes and funds. Vendor, customer, employee and item
  are left out, because they are people and goods and not a use of money.
- Nothing in an entry says how it was corrected, so a member may say that a
  difference was put right, as with a file.

### QuickBooks Online gets what each record is

| Fairfold                                       | QuickBooks Online                   |
| ---------------------------------------------- | ----------------------------------- |
| An award, or income that came to nothing       | Journal entry                       |
| A payment, or income paid back                 | Expense                             |
| A payment as a bill first                      | Bill, then a bill payment           |
| A return, a repayment, or income               | Deposit                             |
| Money owed, and money received for it          | Invoice, then a received payment    |

- QuickBooks keeps no draft of any of these, so there is no choice of drafts.
  The screen says so.
- Only the home currency goes. A record in another is held.
- A deposit or an expense may have lines below nothing, such as a fee that a
  payment service kept, while its total stays above it.
- Suppliers and customers are separate there and may not share a name, so a
  party can have a contact as each. Whoever income is from is in the note and is
  no contact.
- An invoice has to be for a product or service. Fairfold makes one service for
  each account that money owed goes to.
- Not every kind can be found by its number, so a create first reads that day's
  records of the kind and looks for the number at the start of each note. Each
  create also carries a request ID, which QuickBooks answers with the first
  result if it sees it again.

### Signing in to QuickBooks

- The start and the finish each need the permission to set up the link and a
  recent sign-in to Fairfold.
- The `state` that goes to Intuit is sealed with the tenant, the link, the
  member, the last sign-in before it and a limit of 15 minutes. An answer that
  another member began, or that someone was sent in a link, does not open. Nor
  does one that was used, so a page opened twice cannot replace good tokens with
  a spent code.
- The browser comes back to a page in the console, which does nothing until the
  member chooses **Finish linking**. The code is then sealed and kept, and the
  worker swaps it for tokens, so the web server never holds a token and calls
  nobody.
- Tokens are sealed under `TPS_CONNECT_SECRET`, with a key for that purpose
  alone. The web server may write a sign-in and the database refuses it a read.
- A renewed token may end the one before it. So renewing is a job of its own
  that saves the new tokens and does nothing else, under the lock that already
  keeps a link to one job at a time.
- A sign-in that Intuit no longer takes is deleted, the link stops, and what was
  waiting goes once somebody signs in again. After the accounts have been read,
  it has to be the same company.

## Consequences

- Neither link has been used against the real package. They were written from
  Sage's published API description, and from Intuit's published schema and
  libraries, and tested against stand-ins that follow them. The screens, the
  guide and the known gaps say so. This stays proposed until each has sent one
  record of every kind to a real test company.
- On 29 December 2026 the requests to QuickBooks were typed by hand into Intuit's
  API Explorer, against a company in the United Kingdom with VAT switched on:
  - it takes an expense, bill, deposit and invoice with `NotApplicable` for tax,
    and adds none, even on an account whose own rate is 20%;
  - it refuses a journal entry that has that field (code 5030), so ours has
    nothing about tax. The total of a journal always reads as 0;
  - it takes a deposit and an expense with a line below nothing;
  - it refuses a name already taken with the code 6240, and finds records by day
    and by id as the adapter asks;
  - a voided expense, payment or invoice reads as 0. A journal, deposit or bill
    can only be deleted, and is then not found, with no error;
  - the address of each kind's own page opens the right record in a test company.
- Still to be seen in QuickBooks: a member signing in through Fairfold, a token
  renewed, a create sent twice with one request id, and the page addresses of a
  live company, which differ in the host alone.
- If a worker stops after Intuit has renewed a token and before the new one is
  saved, that sign-in is lost and somebody signs in again. Nothing sent is lost
  or sent twice.
- Ending a link forgets the sign-in here and does not tell Intuit. The guide
  says to disconnect the app in QuickBooks as well.
- Someone using Sage Intacct for payables will not see grants there as bills. If
  they ask for that, it is a choice for them to make knowing the first option's
  risk.
- An app of each organisation's own suits one that runs its own server. Where one
  company runs Fairfold for others, Intuit's developer terms may not let clients
  hand it their app's client ID and secret. It would then need one app of its own,
  which Intuit reviews first. The link would take its client ID and secret from
  the server's settings, and the rest of this would stand. That is still to
  decide.
- Another package that asks a person to sign in needs an adapter, and what it
  says of itself in `accountsPackages`.
