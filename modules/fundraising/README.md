# Fundraising

**First version, new in v1.0.** It has been tested on synthetic data only.

Who gives to a charity, what they gave and what for, who is still to be thanked
and what can be claimed back in Gift Aid. Supporters come from the record of
people and organisations that every tool shares.

It takes no payments and holds no money. It reads what the charity's own payment
services took, and the accounts package stays the book of record
([ADR 0041](../../docs/adr/0041-money-and-the-finance-boundary.md)). How it
works, and why, is in
[ADR 0075](../../docs/adr/0075-supporters-gifts-and-gift-aid.md) and, for
payments, receipts and small donations,
[ADR 0103](../../docs/adr/0103-payments-coming-in.md) and
[ADR 0104](../../docs/adr/0104-receipts-and-small-donations.md).

## What it does

- **Supporters** with what they gave each year, what they promised, how they
  agreed to be contacted, their declarations and their thank-yous on one page.
- **Gifts** recorded by hand or from a bank or giving website's CSV file, with
  who each row matched and what looks recorded already shown before anything is
  saved.
- **Payments** read from Stripe, PayPal or GoCardless with a key that can only
  read, or taken in from a JustGiving, Enthuse or PayPal file. Each waits for
  somebody to say whose it is, or is recorded by itself where the donor is known
  for certain and the charity has switched that on.
- **Refunds, disputes and failed payments** that put the gift right, and the Gift
  Aid with it.
- **Money in the bank**: each payout with the gifts, fees and refunds that made it
  up, and cash and cheques paid in together.
- **Lists** of gifts and supporters that can be searched, narrowed and
  downloaded as CSV.
- **Restricted gifts**, in the donor's own words, linked to a fund in Fund
  Accounting.
- **Regular gifts and pledges**, with what is due, what came in and what was
  missed.
- **Legacies**, from the first word of one to the last payment.
- **Campaigns and appeals** with targets, and what each brought in by month.
- **A pipeline** of asks to trusts, companies and major donors, in the
  organisation's own stages.
- **Thank-you letters** by email or on paper, one for all of a donor's waiting
  gifts.
- **Receipts** by email when a payment is recorded as a gift, switched on for each
  payment service.
- **Gift Aid**: declarations with their dates and wording, checks for what
  cannot be claimed, and a claim whose lines a person downloads and sends to
  HMRC themselves. Tax on a gift paid back is taken off the next claim.
- **Small cash donations** that need no declaration, with the working for each tax
  year, on the same claim.
- **A landing page** that says who has waited too long for a thank-you, what is
  late and what is coming up.

The [guide to supporters, gifts and Gift Aid](../../docs/admin/fundraising.md)
explains how to set it up and use it.

## What it does not do yet

- It takes no card or Direct Debit payments. Donors give on the service's own
  page.
- The Stripe, PayPal and GoCardless connections were tested against stand-ins, and
  none has read a real account. PayPal's transaction codes are unconfirmed.
- No real JustGiving or Enthuse file has been tried. A person checks which column
  is which.
- It sends nothing to HMRC. Direct submission needs HMRC to recognise the
  software.
- Small donations collected in a community building have a limit of their own,
  which it does not work out. HMRC's rules for the scheme were taken from
  summaries, so check them before a first claim.
- The downloaded lines follow HMRC's published guidance on its schedule. They
  have not been tried in the spreadsheet itself or in a real claim.
- Appeals are written and sent in Communications, and what a mailing brought in
  is known only by the campaign a gift is recorded under.

Like every Fairfold tool, Fundraising works on its own or alongside the others.
Fund Accounting, CRM and Communications each add a part when they are switched
on. It runs on the shared platform: accounts and permissions, an audit log, the
shared record of organisations and people, and the data warehouse. See the
[project README](../../README.md) for the whole suite and what is built today.

Code name: `fundraising`.

## Who does what

Each duty is its own permission, and no code checks a role's name. Two roles
ship, and an organisation can change them or make its own:

| Role                                | What it allows                                                                                                    |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Fundraise and look after supporters | Record gifts, promises, legacies and declarations, thank donors, run campaigns and asks, and change the settings  |
| Claim Gift Aid                      | Record gifts and declarations, make up claims, download their lines, and record them sent and paid                |

Administrators can do what the first role does. Programme managers can too,
apart from the settings. Analysts can see everything. Only **Claim Gift Aid**
can make a claim.

## Switching it on

No tenant has the tool unless a tenant admin switches it on
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)). Switching it off
keeps its data, which returns when it is switched back on.

## What belongs to this module

| What                     | Where                                                    |
| ------------------------ | -------------------------------------------------------- |
| Database schema          | `fundraising`                                            |
| Migrations               | `packages/db/migrations/NNNN_fundraising_<description>/` |
| Field classification     | `packages/db/classification/fundraising.ts`              |
| Generated database types | `packages/db/src/generated/fundraising.ts`               |
| Published contracts      | `modules/fundraising/src/contracts/`                     |
| Routes and services      | `modules/fundraising/src/server/`                        |
| Staff screens            | `modules/fundraising/src/console/`                       |
