# Fundraising

**First version, planned for v1.1.** It is on the demo, on synthetic data
only.

Who gives to a charity, what they gave and what for, who is still to be thanked
and what can be claimed back in Gift Aid. Supporters come from the record of
people and organisations that every tool shares.

It takes no payments and holds no money. Gifts are recorded once they are in
the bank, and the accounts package stays the book of record
([ADR 0041](../../docs/adr/0041-money-and-the-finance-boundary.md)). How it
works, and why, is in
[ADR 0075](../../docs/adr/0075-supporters-gifts-and-gift-aid.md).

## What it does

- **Supporters** with what they gave each year, what they promised, how they
  agreed to be contacted, their declarations and their thank-yous on one page.
- **Gifts** recorded by hand or from a bank or giving website's CSV file, with
  who each row matched and what looks recorded already shown before anything is
  saved.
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
- **Gift Aid**: declarations with their dates and wording, checks for what
  cannot be claimed, and a claim whose lines a person downloads and sends to
  HMRC themselves. Tax on a gift paid back is taken off the next claim.
- **A landing page** that says who has waited too long for a thank-you, what is
  late and what is coming up.

The [guide to supporters, gifts and Gift Aid](../../docs/admin/fundraising.md)
explains how to set it up and use it.

## What it does not do yet

- It takes no card or Direct Debit payments.
- It sends nothing to HMRC. Direct submission needs HMRC to recognise the
  software.
- The Gift Aid Small Donations Scheme is not covered.
- A donor with no email address cannot be on the shared record, so their gift
  has no donor and no Gift Aid.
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
