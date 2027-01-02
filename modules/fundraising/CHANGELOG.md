# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.5

### Fixed

- A donation JustGiving has not paid out yet, which its donation report gives the
  payout reference 0, waits with no payout and is not put in one called 0.

## v1.2.4

### Fixed

- Moving an ask from a page opened before a colleague changed it is refused, as
  other saves are.

## v1.2.3

### Fixed

- A gift whose donor or amount is corrected goes back on the list to be thanked.
- A pledge's history says which instalment changed, and from what amount.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: Gift Aid declarations and a claim's small donations.

## v1.2.1

### Fixed

- Two gifts with no donor and no reference are asked about as well, where the day,
  amount, way of giving, campaign and fund are the same.
- What is left of a gift after a payment service took part of it back reaches the
  accounts package when it is then given back by hand.
- Money a payment service had yet to pay out when it was disconnected counts in a
  fund from the day the service took it, not as still to come for good.

## v1.2.0

### Added

- Fund Accounting shows what came in for each fund, and the link to the accounts
  package can send gifts and Gift Aid without naming a donor.
- Stripe, PayPal and GoCardless accounts read each morning with the charity's own
  key, and files from JustGiving, Enthuse and PayPal. Each payment waits for
  somebody to say whose it is (ADR 0103).
- Payouts matched to the gifts, fees and refunds in them.
- Refunds, disputed cards and failed payments put the gift right, and the next Gift
  Aid claim gives back any tax claimed on it.
- Cash, cheques and card-reader gifts paid in together as one amount.
- Gift Aid that a giving site claims is kept off the charity's own claims.
- Each way to give says how it reaches the bank.
- Receipts by email when a payment is recorded as a gift. They are off until
  switched on for a payment service or a file.
- Claims on small cash and contactless donations with no declaration, with the
  working for each tax year (ADR 0104).

### Fixed

- A gift written 12,50 in a file was read as 1,250.00. It is now shown as a row
  that could not be read.
- A gift written in another currency, such as EUR 50.00, was recorded in the
  file's own currency. It is now shown as a row that could not be read.
- The same file of gifts sent twice no longer records its unnamed gifts again.

## Up to v1.1.2

- First version: supporters from the shared record, gifts recorded by hand or
  imported from a CSV file, regular gifts, pledges and legacies.
- Campaigns with appeals inside them, and a pipeline of asks to trusts,
  companies and major donors.
- Gift Aid declarations with their dates and wording, checks for what cannot be
  claimed, and claims whose lines a person downloads and sends to HMRC.
- Thank-you letters by email or on paper, from the organisation's own wording.
- A landing page of what needs doing, a page for each record with its history,
  and settings for every list, letter and reminder.
- What someone gave on their page in CRM, and restricted gifts linked to funds in
  Fund Accounting.
- Gift Aid records kept for the six years HMRC asks for, through an erasure, and
  then emptied.
- Fundraising's tables in the warehouse, what is recorded about a person in
  subject access, and erasure and merges that reach it.
- A tool for AI agents to list campaigns and what they raised, read only.
