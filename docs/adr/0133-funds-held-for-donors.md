# ADR 0133: Funds held for donors

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner (not decided yet; built for v1.2 so that it can be tried)
- **Amends, if accepted:** [ADR 0041](0041-money-and-the-finance-boundary.md)
  ("No ledger") and [ADR 0102](0102-income-and-what-is-left-in-a-fund.md)
- **Builds on:** [ADR 0072](0072-funds-budgets-and-what-draws-on-them.md),
  [ADR 0025](0025-party-matching-merge-and-search.md) and [ADR 0027](0027-erasure-across-modules-and-audit.md)

## Context

Some foundations keep money for a donor. The donor gives a sum, says what it
should support, and may be asked about each award. The foundation awards grants
from it, usually charges for looking after it, and once or twice a year has to
show the donor what happened. Part of the money is often capital: it is invested
and kept, and only what it earns, or a share the foundation releases, is spent.

ADR 0102 gives Fund Accounting most of the sums: a balance copied from the
accounts, plus the gifts and Gift Aid since, less what was paid since. It leaves
out four things such a foundation needs (issue 876):

- its charges
- the split between capital and what may be spent
- what the donor said about an award
- a statement for the donor

The published rates show how much the charges differ. UK Community Foundations'
[guide to donor advised funds](https://www.ukcommunityfoundations.org/media/pdbexoaj/daf-guide-07-26-update.pdf)
describes a yearly share of the capital for an endowed fund and a share of each
gift for one that is spent as it comes in. So no rate or rule can be built in.

## Options considered

1. **Leave it to the accounts, and only print what Fairfold has.** The statement
   would miss the charges and the investments, which are what the donor asks
   about first.
2. **Read all of it from the accounts package.** Packages keep funds in different
   ways, many do not split capital from the rest, and those linked by a file
   cannot be read. ADR 0102 turned this down for balances for the same reasons.
3. **Keep a ledger for each fund.** It would answer everything and compete with
   the accounts, which ADR 0041 forbids.
4. **Record the few entries Fairfold cannot know, on top of ADR 0102's sums.**
   Start from the accounts' figure, record charges and investment changes as
   entries, and give way to the next figure.

## Decision

Option 4 (migration 0563).

### Entries

- A member who manages funds can record an entry on a fund: a charge, investment
  income, a gain, a loss, capital released to spend, or money added to the
  capital. It has a day and an amount, and says whether it was the capital or
  what may be spent that changed.
- An entry is never changed. One recorded wrongly is taken out, which keeps the
  row, and another is added.
- **Nothing is stored as a balance.** What was in a fund on a day is the latest
  figure from the accounts up to that day, and every gift, payment and entry
  after it. The fund's page, the charges and the statement all use the same sum.
- A gift moves a fund on the day it reached the bank, and a payment service's fee
  on the day it left, as ADR 0102 now has it. One that has not arrived is on no
  statement. A charge on gifts goes by the day each was received instead, because
  that day does not move when a cheque is paid in later, so no gift is charged
  for twice.
- An entry dated up to the day of a figure is taken to be in that figure, as ADR
  0102 does with gifts and payments. A charge is different: Fairfold often knows
  of it before the accounts do. So whoever copies a figure can tick the entries
  it does not have yet, and those still count, once.

### Capital

- A fund can keep capital. Whoever copies its figure says how much of it is
  capital. Until somebody has, the page and the statement say that it is **not
  known**, and never that it is nothing.
- The organisation chooses for each fund whether gifts add to the capital.
- Money paid out never comes from the capital. The capital has to be released
  first, as an entry, so there is a record of it.
- What is left to spend leaves the capital out, and so do the warnings about
  promising more than there is.
- Fairfold does not say what a charity may do with its capital. That is for its
  trustees and the terms of the gift.

### Charges

- Each organisation writes its own: a share for a year of what is in the fund, a
  share of the gifts that come in, or a set sum for a year. It is charged every
  month, quarter, half year or year, and can be paid to another fund.
- How a charge is worked out never changes once it is added, so one that was
  taken can always be explained. A new rate is a new charge.
- Fairfold works out what is due and shows how. **Nothing is taken until a member
  has looked at it.** They can change an amount, and say why. The amount Fairfold
  worked out is kept beside it.
- The same days cannot be charged for twice under one charge.
- A charge is an entry in Fairfold and nothing else. It is not sent to the
  accounts, and the page says so. The organisation's accounts need their own
  journal.

### What the donor said

- Staff record it, on an application or an award: the donor suggested it, agreed,
  would rather not, or did not reply. The donor does not sign in.
- **The organisation decides.** A fund can be set so that the donor is asked. Then
  choosing it with nothing recorded gives a warning, and so does choosing it
  against what the donor said. As in ADR 0072, whoever goes ahead says why, and
  nothing is blocked.
- What was said belongs to the donor who said it, so a fund whose donor changes
  does not pass it to the next one.

### The statement

- It covers any days from the first figure to today: what was in the fund, one
  line for each kind of money in and out, what was awarded and is still to pay,
  and what is left.
- **It always adds up.** Where a figure from the accounts differs from what
  Fairfold had worked out, the difference is a line of its own.
- It is worked out when somebody opens it. To give it to the donor, print it or
  save it as a PDF.
- It says that the organisation's accounts are the official record.
- It names no other giver, nobody who was turned down, and no person who was
  given a grant.

### What ADR 0041 still forbids

Everything else in it: double entry, a chart of accounts, VAT, closing a year,
and holding anybody's money. The accounts stay the book of record. An entry here
is a note of what they have or will have, and the next figure copied from them
replaces it.

### Personal data

A fund's donor can be a person. What they said is in their subject access copy. An
erasure empties the notes about it and leaves the answer, because it is the
record of how the organisation decided, and by then the party names nobody. A merge
moves it with the donor. The warehouse gets none of the new tables or columns in
this version.

## Consequences

- An organisation that charges in Fairfold and in its accounts does it twice. The
  difference column shows where the two disagree.
- The statement is as good as the entries. Investments nobody recorded show as
  one line of difference when the next figure is copied.
- An accountant has not reviewed the statement's lines or their names. Fairfold
  makes no claim that it meets any accounting standard.
- Left for later: a sign-in for donors, a named person who speaks for a donor, the
  terms of the agreement and when it is reviewed, sending charges to the accounts
  package, charges in bands or with a minimum, charges for part of a period,
  sharing one gift between capital and spending, and the new figures in the
  warehouse.
