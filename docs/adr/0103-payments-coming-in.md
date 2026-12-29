# ADR 0103: Payments coming in

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner
- **Builds on:** [ADR 0041](0041-money-and-the-finance-boundary.md) and
  [ADR 0075](0075-supporters-gifts-and-gift-aid.md)

## Context

A charity's gifts reach it through several places: a card form on its website,
a Direct Debit provider, giving sites, and somebody walking to the bank with
the cheques. Fundraising could record each gift by hand or from a file, but the
gift and the bank statement never met. Stripe pays out one amount for forty
gifts, less its fees and last week's refund, and somebody works out why in a
spreadsheet.

Money also goes back. A refund, a disputed card or a Direct Debit that fails
after it was confirmed changes the gift, its Gift Aid and the accounts. If
nobody notices, the charity claims tax it is not owed.

ADR 0041 sets the limits: Fairfold holds no money, sees no card, and is not a
payment institution.

## Options considered

For how payments arrive:

1. **Take payments in Fairfold**, through a provider's hosted page. Donors
   could give without leaving the charity's site. It makes every charity's
   giving depend on our software being up, needs a public page and an agreement
   with each provider, and most charities already have a form that works.
2. **Listen for each provider's webhooks.** Payments show within seconds. It
   needs a public address that accepts requests from outside, a signature check
   for each provider, and a nightly read as well for whatever was missed.
3. **Read the charity's own account, with a key that can only read.** Payments
   show the next morning, or when somebody asks.

For whose a payment is:

4. **Record every payment as a gift.** Quick, and wrong whenever the payment
   was a ticket or two people share a name.
5. **Keep each payment until a person says what it is**, and let the charity
   choose to have the certain ones recorded without anybody looking.

For JustGiving and Enthuse:

6. **Their interfaces.** JustGiving gives its data interface out case by case.
   We found no published documentation for one from Enthuse.
7. **The CSV report each lets a charity download.**

## Decision

Options 3, 5 and 7 (migration 0505).

### Connections

- A charity connects its own **Stripe**, **PayPal** or **GoCardless** account
  with a key it makes there. Stripe's must be a restricted key and a secret key
  is refused. GoCardless's should be a read-only token and PayPal's app should
  have transaction search alone, but neither says what it may do, so the screen
  asks for that and cannot check it.
- The code that talks to a service has two operations, read what happened and
  read what was paid out. Nothing in it can charge, refund or move money. The
  only request that is not a `GET` signs in to PayPal.
- Keys are sealed under `TPS_CONNECT_SECRET`, as the accounts link's are
  ([ADR 0073](0073-accounts-link-and-money-owed.md)). The API can write one and
  cannot read it back. Disconnecting deletes it.
- The worker reads each connection early every morning, and when somebody
  chooses **Read it now**. A refused key stops the connection and says so on
  Fundraising's first page.
- There are no webhooks, so there is no address for anybody to send a false
  payment to.

### Payments

- Everything a service or a file says happened is kept as a **payment**: money
  in, a refund, a dispute, a failure, a fee. Each has the service's own
  reference and is taken in once, however often it is read.
- A payment waits until somebody says whose it is, that it is a gift recorded
  already, or that it is not a gift. Fairfold suggests a donor, and says how it
  found them. A match by name alone is marked as a guess.
- A payment from before the day reading started can still be in a later payout.
  It waits, marked as such, and is never recorded by itself, because the gift
  was probably recorded by hand. Nothing is guessed about it, so its payout does
  not reach the accounts without it.
- A connection can be told to record payments from **donors who are known for
  certain**: somebody who has paid this way before, or whose email address and
  name both match. Everything else waits. Refunds always wait.
- Who paid is emptied from the payment once it is a gift, because the donor's
  own record has it, after 90 days where it was not a gift, and after 365 days
  where nobody has said. No card number
  or bank account is kept.

### Money that goes back

- Putting a refund, a dispute or a failure right takes the gift out, with the
  day and the reason. Where part of a gift went back, the gift is taken out and
  a smaller one stands in its place, linked both ways.
- If Gift Aid was claimed on it, the next claim gives that tax back, as ADR
  0075 has it. A gift on a claim still being made up has to come off it first.
- Money won back in a dispute is a payment again, from the same donor. So is a
  refund that the service could not send. A refund that was only asked for, or was
  cancelled before it went, never comes in.
- Money can go back from a payment that was never read, because it was paid
  before the first day asked for. A person says which gift it was, and that gift
  is given back in the same way.
- A giving site's file says which way a dispute went only by its sign. Where the
  file has nothing below zero, the row is left out and listed, and never guessed.
- A refund has the day it left. Where a file gives only the day of the donation,
  that is the day of the payout it was taken out of.
- Saying that a payment was not a gift takes out the gift it was recorded as only
  when that is asked for. Where somebody recorded it a moment ago, it is refused,
  so that one person's work is never undone by another's older page.

### Payouts

- A **payout** is one line on the bank statement. It holds the payments, fees
  and refunds that made it up, and the page shows how they add up. Whatever the
  service does not explain is shown as its own line and never hidden.
- Stripe and GoCardless say what is in each payout. PayPal does not, so
  everything since the last withdrawal is taken to be in the next.
- A payout is **matched** once it has arrived and nothing in it waits. What is
  in it is then fixed, except which fund a gift is for. A payout from a file is
  open again when a later file has more of it, because a report downloaded early
  has only part, but not once the accounts have it. The accounts link shows a
  payout that was sent before its fund changed. Only a matched payout goes to the accounts, as one sum
  with a line for each fund, the fees, and what went back.
- Cash, cheques and anything else that reaches the bank with other gifts is
  **paid in together** by hand, with the slip's number and any charge. Each way
  of giving says how it arrives, in the organisation's own settings.

- The database holds to this as well (migration 0508). It refuses a gift of more
  than was paid, a payout matched while something in it waits, a gift that
  reaches the bank twice, tax claimed on a gift that was taken out, and more tax
  given back than was claimed.

### Giving sites

- JustGiving, Enthuse and PayPal files are read in the browser. The columns are
  guessed from their headings and a person puts them right. Payments then wait
  to be checked, like any other.
- Where the **site claims the Gift Aid**, its gifts are kept off the charity's
  own claims, and the Gift Aid it sent on is a line of its own in the payout. Gift
  Aid it takes back after a refund is one below zero.
- Where the charity had **already claimed** on such a gift, HMRC has paid twice.
  The gift is marked as claimed by the site and stands, and the charity's next
  claim gives its own part back.

### The demo

Anyone can sign in to the hosted demo, so it accepts keys to a service's test
account only. Its own connections open with nothing and are never read.

## Consequences

- Donors still give on the service's own page. Fairfold has no donate page and
  sets up no Direct Debits.
- A payment can take a day to show.
- The clients were written from published descriptions of each service and
  tested against stand-ins. **None has read a real account.** PayPal's
  transaction codes in particular come from memory of its documentation, which
  we could not open. No real JustGiving or Enthuse file has been seen either.
  Somebody should connect a test account, and hold a month of payouts against a
  bank statement, before a charity relies on it.
- GoCardless lists what was in a payout for a limited time. An older one is
  worked out from the payments since the last.
- A charity's gifts from before the upgrade are not asked about for ever: gifts
  are listed to be paid in for six months, or for longer where small donations
  are claimed on ([ADR 0104](0104-receipts-and-small-donations.md)).
- An install that limits outgoing requests has to allow each service's address
  ([guide](../self-hosting/install.md)).
