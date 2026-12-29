# ADR 0122: Matching payments to the bank's export

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

Payments ends when somebody records that the bank has paid a run (ADR 0043).
Nothing then checks that the bank did. A finance team does it by hand: they
download the account's transactions and tick off each payment. That is how they
find one that never left, one that left twice, or one at the wrong amount.

A bank's export is also a sensitive file. It names staff in the payroll,
people paid expenses and everybody who gave money that month. Most of it has
nothing to do with the payments made in Fairfold.

There is no link to a bank here. Reading an account directly needs a regulated
provider and a consent that lapses, which is a decision of its own.

## Options considered

1. **Send the whole file to the server and match it there.** It is the simplest
   to build, and what most packages do. The server would hold payroll and
   donors' names, however briefly, and every log and backup becomes a question.
2. **Send only the lines of money going out**, as membership's bank statement
   page does for money coming in. Better, but payroll is money going out.
3. **Match in the browser and send only what a person has matched.** The server
   sends the browser the payments made around those dates, which the member can
   already read in the ledger.

To avoid counting a line twice, we also looked at keeping a digest of each line.
A digest of a short bank description can be guessed back to its words, and it
is not needed: a payment is matched once, so a file chosen a second time finds
its payments matched already.

## Decision

Option 3.

**The file stays on the member's computer.** The browser reads it, finds the
payments and shows them. For each line the member matches, it sends the day, the
amount and the ids of the payments. The bank's words are never sent and never
kept, and neither is any other line.

**Every match is a person's.** The page suggests, and says how it found each
one:

- the reference that the payment file gave the bank, which is as good as certain
- the payee's name and the amount, within 10 days. Where the line could name two
  payees, it is left for a person.
- the total of a whole run, where the bank takes a run as one sum
- the payee's name and an amount within a tenth, or 50.00 where that is more, as
  a bank's charge leaves it, or the right amount up to 60 days away. The page names
  the payment and does not choose it.
- the amount alone, where only one payment and one line have it. Grants are often
  round amounts, so the page names the payment and does not choose it.

A line is said to be matched already only where it shows our reference or names
the payee. One that only has the day and amount of an earlier match may be that
line or another, since the bank's words are not kept, so the page says which
match it is like and does not offer to undo it. A line in a currency other than
the account's is left out, with the reason.

It also shows what does not fit: a payment that looks as if it left twice, a
line for a run nobody has recorded as paid, an amount or a day that differs, and
the payments the file does not show. An amount that differs, or a day more than ten
from the payment's, is matched only once somebody ticks that they have looked,
and the server checks both again.

**A match changes nothing else.** It moves no money, and does not alter a
payment, a run, the date recorded as paid or a fund. It is a note of what the
bank did. A run is still recorded as paid by whoever releases runs.

**The tables are small** (migration 0541). `finance.bank_line` holds a day, an
amount, a currency, who matched it and when. `finance.bank_line_payment` holds
the payments it paid, each at most once. Rows are added and deleted, and never
changed. Undoing a match deletes it, and the audit log keeps what both steps
said.

**Permissions stay as they are.** Whoever reads payments sees the matches, and
whoever prepares payment runs makes and undoes them. No money moves, so
nobody is asked to sign in again.

## Consequences

- Fairfold can say which payments have been seen to leave the bank and which
  have not, without holding a bank statement.
- Nobody can go back to a line's wording in Fairfold. The bank's own record is
  the place for that.
- The payments are matched to a day and an amount, so a member who chose the
  wrong file would only find out from its contents. The page shows the lines and
  the payments it could not find before anything is matched.
- A line has no identity of its own, since nothing of its wording is kept. Two
  people working on the same file at once can match two payments of one amount to
  the same line. The list of matches shows both, and the next time the file is
  chosen the page lists the match that has no line left.
- A year's file at most is read at a time, and 200 lines are matched at a time.
- Banks lay their exports out differently, and some change them. The page
  guesses the columns and the member checks. An indicator column that holds
  only "DR" or "CR" beside an unsigned amount is not read yet.
- The files it was tested on are made up, laid out the way we understand the
  large UK banks lay theirs out. No real bank's file has been tried.
