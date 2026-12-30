# ADR 0102: Income, and what is left in a fund

- **Status:** accepted
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner
- **Amends:** [ADR 0041](0041-money-and-the-finance-boundary.md) ("No ledger")
  and [ADR 0072](0072-funds-budgets-and-what-draws-on-them.md)
- **Amended by:** [ADR 0133](0133-funds-held-for-donors.md), on charges and
  investments recorded on a fund
- **Builds on:** [ADR 0073](0073-accounts-link-and-money-owed.md),
  [ADR 0075](0075-supporters-gifts-and-gift-aid.md) and
  [ADR 0088](0088-a-file-any-accounts-package-can-import.md)

## Context

Fund Accounting says how much of a fund's budget is spent and promised. It does
not say what people ask first: how much of this donor's money is left. ADR 0072
left that out on purpose, and ADR 0041 forbids a balance of our own, because a
second set of books would have to be reconciled with the real one.

Fairfold now knows most of what is needed. Fundraising has the gifts and the
Gift Aid, each with the fund it is for. Grants, Payments and Activities have
what was paid and what is promised. What it can never know is everything else
that moves a fund: salaries, investment gains, a transfer the auditors asked
for.

The accounts link has the same gap. It sends what goes out and what is owed
back, so an organisation still types in every gift.

Aaron was asked on 29 December 2026 whether Fairfold should show what is left in
each fund, and chose to, starting from the accounts.

## Options considered

1. **Add up all the income and spending Fairfold has ever seen.** Wrong from the
   first day for any charity older than its Fairfold, and it drifts further with
   each cost paid elsewhere.
2. **Read each fund's balance from the accounts package.** The true figure, but
   packages keep funds in different ways: as tracking options, classes,
   dimensions or not at all. Those linked by a file cannot be read.
3. **Start from a balance someone copies from the accounts, and work out the
   rest.** Works with any package, says what day it starts from, and is put
   right by copying a newer balance.

## Decision

Option 3 (migration 0500).

### What is left

- Somebody who manages funds copies what the accounts said was in a fund at the
  end of a day. A figure is never changed. One copied wrongly is taken out,
  which keeps the row, and another is added.
- **Left now** is the latest figure, plus what came in after that day, less what
  was paid after it. **Left after promises** takes off everything agreed and not
  yet paid, whenever it is due.
- Accounts often show a grant as spent when it is awarded. Whoever copies the
  figure says how much of that is still unpaid, and it is added back, so that a
  promise is not taken off twice.
- It is **worked out each time it is read and never stored**, here or in the
  warehouse. The warehouse has the figures people copied and nothing made from
  them.
- With no figure copied there is no answer, and the page says so instead of
  guessing.
- Each newer figure is shown beside what Fairfold would have said for that day,
  with the difference. It is money that one of the two does not know about.
- A fund that has promised more than is left is on the list of what needs doing,
  and choosing it for an award gives a warning. As in ADR 0072, nothing is
  blocked.

### Income

- What came in for a fund is read from Fundraising: gifts by the day they
  arrived, less any paid back, and Gift Aid by the day HMRC paid, shared between
  the funds the gifts went to. Fund Accounting gets totals for a day and never a
  donor.
- A gift with no fund goes to the one the organisation chose for that. If it
  chose none, the landing page says how much there is. The choice has no date of
  its own, so changing it moves old gifts too. The page says so first. A new
  balance on both funds settles what is left in each, as for anything else.
- Since payments coming in (ADR 0103), a gift can reach the bank days after it
  was given, with a fee taken off. A figure from the accounts has only what the
  bank had by its day. So **what is left** goes by the day money reached the
  bank, which is the day of the payout or the paying-in it was in, and takes off
  the fees kept, on that same day and from the fund that has gifts with no fund.
  **What came in** for a period still goes by the day a gift was received and is
  never less a fee. A gift that a payment service has yet to pay out counts as
  come in since the last figure, unless its connection has ended: nothing reads
  that payout then, so it goes by the day the service took it, its fee and
  anything that went back with it. A gift that is on no paying-in and in no payout
  keeps the day it was received, because nothing tells one recorded before
  payments were kept from one still waiting to be paid in. A gift recorded by
  mistake is in no period; only money paid back is taken off, on the day it left
  the bank.

### Income in the accounts

The accounts link can send income (migration 0501).

- There is a record for each sum that reached the bank, because that is what
  somebody matches to a statement. Money that arrived after a fee was taken is
  one record for what arrived. The gifts are at their full value on their own
  line, with the fee beside them.
- Each part goes to its fund's income account, or else to the one for donations,
  Gift Aid or fees.
- **No donor is named to the accounts.** Gifts go under one name the
  organisation chooses. Only HMRC, or a service that pays the money over, goes
  under its own.
- If a gift's amount, day, currency or fund changes after it was sent, the
  record shows as different. As in ADR 0073, Fairfold says so and corrects
  nothing in the accounts. A move between funds that share an income account and
  a category is no change there, so it does not show. Once a member says the accounts were put right, the
  record keeps what the income came to then (migration 0502), so that the next
  change shows as well.
- What was sent is compared whatever the link's start date has moved to since.
- Sending income is off until someone turns it on.

### What ADR 0041 still forbids

Everything else in it. There are no double-entry books, no chart of accounts, no
VAT and no closing of a year. Fairfold holds nobody's money. The customer's
accounts stay the book of record, and "what is left" is never called the fund's
balance. The words on the page are that it counts what Fairfold knows of.

ADR 0041 says that Fairfold never computes a balance to compete with the
ledger's. This one starts from the ledger's, names the day, and gives way to the
next one.

## Consequences

- The answer is as good as the last figure copied. An organisation that pays a
  lot from a fund outside Fairfold needs to copy one each month or quarter, and
  the difference column shows how far apart they had drifted.
- Fund Accounting reads Fundraising through its published functions, so with
  Fundraising off nothing comes in, and with Fund Accounting off income goes to
  the accounts with no fund.
- Every gift recorded on its own is a record on its own in the accounts. That
  suits bank transfers, and is long for a charity that pays in many cheques at
  once. Payments that arrive together are for the next ADR.
- How Xero shows a bank entry with a line below nothing, such as a fee, is the
  first thing to check in an organisation's own Xero.
- An organisation agrees the entries with its accountant before it sends them.
