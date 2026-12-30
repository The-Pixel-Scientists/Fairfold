# ADR 0075: Supporters, gifts and Gift Aid

- **Status:** accepted
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner
- **Amended by:** [ADR 0102](0102-income-and-what-is-left-in-a-fund.md): Fund
  Accounting now reads what came in for each fund
- **Builds on:** [ADR 0033](0033-consent-and-communications.md),
  [ADR 0041](0041-money-and-the-finance-boundary.md) and
  [ADR 0072](0072-funds-budgets-and-what-draws-on-them.md)

## Context

A charity that raises money needs to know who gave, what they gave for, who
is still to be thanked and what it can claim back from HMRC. That is usually
a donor database bought on its own, with its own copy of everybody's name and
address beside the one the rest of the charity uses.

Fairfold already has that record of people and organisations, their consent,
a tool that sends mailings and, in Fund Accounting, the funds a gift can be
restricted to. Fundraising (`fundraising`) adds the giving. ADR 0041 sets its
limits: it takes no card or Direct Debit payments, holds no money, runs no
lotteries, and the accounts package stays the book of record. _Since [ADR
0103](0103-payments-coming-in.md) it reads what a payment service took. It
still takes nothing itself._

Gift Aid needs the most care. A charity that claims wrongly pays the money
back, sometimes with a penalty, and HMRC can ask for the declaration behind
a claim years later.

## Options considered

1. **Link to a donor database.** It suits an organisation that has one. It
   leaves two address books and two records of consent, which is what the
   shared record exists to end.
2. **Record gifts as income in Fund Accounting.** One place for money in and
   money out. But Fund Accounting has no income by design (ADR 0072), and a
   gift is about a person as much as an amount.
3. **A tool for giving on top of the shared record**, which names a fund where
   Fund Accounting is on and claims Gift Aid through a file a person sends.

## Decision

Option 3.

### Supporters

- A supporter is a person or an organisation on the shared record who has
  given, promised, been asked, or left something. There is no supporter table
  and no second address.
- A gift may come from nobody named, such as a collection. It can be given a
  donor later.
- Whether someone may be asked for money comes from the shared consent
  record. The organisation chooses which of its consent purposes cover asking.
  A supporter's page shows their answer for each way of reaching them, and
  someone who asked for contact to stop shows as **No** whatever they once
  agreed to.
- Appeals go out through Communications, which checks consent for each
  person. Fundraising sends only thank-yous. A thank-you is about a gift
  somebody made, so it needs no consent to marketing, and its wording should
  not ask for more.

### Gifts

- A gift is an amount in one currency, a day, a way of paying and, where there
  is one, a campaign, a fund, and the regular gift, pledge, ask or legacy it
  came from.
- What a donor said a gift is **for** is kept in their words, beside the fund.
  Fund Accounting reads nothing from here and its figures do not change: the
  restriction tells people which fund to choose.
- A gift is never deleted. It is taken out with a reason, and stays on the
  record counting for nothing.
- **Imports** read a CSV file in the browser. The person sees who each row
  matched, how, and what looks recorded already, and says what to do with each
  before anything is sent. A match by name alone is marked as a guess. The
  file is not kept.

### Regular gifts, pledges and legacies

- What is due is worked out from the promise when it is read, and what came in
  counts towards the earliest day first. Nothing is taken from anyone: a
  missed payment is a prompt to ask.
- A missed payment can be let go. A regular gift that changes amount is
  stopped and a new one started, so the history says what was promised when.
- A legacy follows the estate and not a donor. Its gifts carry no Gift Aid,
  and never join the list of people to thank.

### Asks

Trusts, companies and major donors are followed as asks through stages in the
organisation's own words. What the software needs to know, whether a stage is
open, won or lost, is kept beside the word. An ask's likely amount is its
amount times how likely it is, which a person can change. Every ask has
somebody who looks after it.

### Gift Aid

- A **declaration** keeps the donor's name and home address, the exact words
  they agreed to, how and when they gave it, and what it covers: one gift, or
  every gift from a day, up to four years back. A spoken one covers nothing
  until the day it was confirmed in writing is entered.
- Where each gift stands is worked out by the database and said in words:
  ready, no declaration, too much back, too late, and so on. A gift is held up
  if any of HMRC's conditions that can be checked is not met. A person can say
  that a gift can never be claimed on, and why.
- A **claim** gathers what is ready up to a day. A person checks it, takes
  gifts off, downloads the lines and sends them to HMRC themselves. Nothing is
  submitted from here. Direct submission needs HMRC to recognise the software,
  and a claim is a legal statement by the charity, so this waits until that is
  wanted. A claim already holds what a submission would need.
- A line on a claim keeps the name and address it was made with. A later move
  or merge does not change what HMRC was told.
- When a gift already claimed on is taken out, the next claim gives its tax
  back.
- One claim is made up at a time. Making, changing and downloading a claim ask
  the person to confirm it is them, because the file holds names and home
  addresses.

### Personal data

- Subject access gives a supporter everything recorded about them.
- Erasure empties notes, letters, estate names, what an ask was for and a
  donor's words about a gift, clears the bank's reference, which often holds the
  payer's name, and takes them off a claim nobody has sent. Amounts and days
  stay, and name nobody. It stops what they promised, because no gift from them
  can be recorded again, and takes them off a legacy they were the contact for.
- HMRC asks for Gift Aid records to be kept for **six years** after the end of
  the financial year they relate to. A claim that is sent puts that day on its
  lines and on the declarations behind it. Until then they survive an erasure.
  After it, a nightly job empties the names and addresses, unless the
  declaration still covers new gifts or the donor is under a legal hold.
  A claim put back to a draft keeps the day for a donor already erased, and
  once no claim needs their declaration it is emptied there and then.
  Before anyone is erased, staff see what stays and until when, on the basis
  `gift_aid_records` (ADR 0070).
- The database refuses to write about an erased person. A merge moves
  everything to the record that stays.
- The warehouse gets amounts, days and words from the lists, with ids and no
  notes, letters, addresses or names of people.

## Consequences

- One record says what an organisation gives and what it is given, which
  matters where a trust funds a charity that also makes grants.
- An organisation without Fund Accounting, CRM or Communications can still use
  it. The parts that need the missing tool are not shown.
- The shared record needs an email address for a person. A donor who gave by
  post and has none cannot be on it, so their gift is recorded with nobody
  named and cannot carry Gift Aid. This is the largest gap. It belongs to the
  shared record, and is worth settling before a charity with many older donors
  moves in. _Settled by [ADR 0090](0090-people-without-an-email-address.md)._
- Gift Aid is for gifts in pounds. The Gift Aid Small Donations Scheme, which
  needs no declaration, is not covered.
- HMRC takes only its own spreadsheet, so somebody copies the values across.
- The limits, rates and time limits are HMRC's as they stood in December 2026
  and live in one file, `modules/fundraising/src/contracts/gift-aid.ts`. They
  need checking when a Budget changes them.
- The kept-by-law mechanism in ADR 0070 should take over the six years here
  once it is merged, so an organisation sees every such rule in one place.

## Sources

- [Gift Aid declarations](https://www.gov.uk/guidance/gift-aid-declarations-claiming-tax-back-on-donations)
- [What donations can be claimed on](https://www.gov.uk/guidance/gift-aid-what-donations-charities-and-cascs-can-claim-on)
- [The schedule spreadsheet](https://www.gov.uk/guidance/schedule-spreadsheet-to-claim-back-tax-on-gift-aid-donations)
- [Claiming Gift Aid as a charity](https://www.gov.uk/claim-gift-aid)
