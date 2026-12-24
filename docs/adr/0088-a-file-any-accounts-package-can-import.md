# ADR 0088: A file any accounts package can import

- **Status:** proposed
- **Date:** 2026-12-24
- **Deciders:** Aaron Gardner
- **Builds on:** [ADR 0041](0041-money-and-the-finance-boundary.md) and
  [ADR 0073](0073-accounts-link-and-money-owed.md)

## Context

ADR 0073 linked Fairfold to one accounts package, Xero, and left the others to
adapters of their own. An organisation on Sage 50, or on anything we never
write an adapter for, could only use the ledger export. That is a list of
payments between two dates. It has no debits and credits, leaves out awards and
money owed, and does not know what was exported last time.

Aaron asked on 24 December 2026 why the link was to Xero and not to any
package, and chose the generic way first, before the Sage Intacct and
QuickBooks Online adapters.

Nearly every package imports journals from a delimited text file. They agree on
little else: the columns, their order and headings, how a date is written, and
whether a debit and a credit have a column each, a sign or a letter.

## Options considered

1. **Widen the ledger export.** The least work, but it keeps no record of what
   went out, so entries would be imported twice or missed.
2. **One fixed file, for each organisation to rework in a spreadsheet.** A
   person reworking figures by hand every month is where mistakes come from.
3. **A file as one more package on the link, with its columns the
   organisation's to set.** Everything ADR 0073 decided about what is ready,
   what is held and what is left out then holds here too.

## Decision

Option 3. The link to an accounts package can be **a file to import**.

### Every record is a journal

- A record's lines are signed amounts that come to nothing: an award is grants
  awarded against grants payable, a payment comes off grants payable or the
  cost and out of the bank, and so on. Money owed is a journal to an account for
  what is owed to the organisation, which only this kind of link asks for.
- Each stands alone. No journal settles another, because a file cannot point at
  something already in the package.
- Payments go once they are paid. There are no bills, because a bill is not a
  journal.
- A record in a currency the accounts are not kept in is held.
- The journals are the entries a person would have typed in. Fairfold keeps no
  balance of any account, so the boundary of ADR 0041 stands.

### The organisation's own codes

Nothing can be read from the package, so a member enters the accounts, the bank
accounts and up to six categories with their options, by typing, pasting or
from a file the package exported. As with the list read from Xero, it is a copy
to choose from and never a chart of accounts of our own. An option keeps its
identity while its code stays, so what was matched to it stays matched. A code
taken off the list holds any record that would go to it.

### The organisation's own columns

A layout is an ordered list of columns. Each says what it holds, its heading,
the most characters it may have and whether it is only on a journal's first
line. Only plain words can be cut to fit: an amount, a date, a code or a name to
match would be a wrong one. A column can hold the same words on every line, for a tax code, or
nothing at all. There are three ways to write a date and three separators. A
layout has to say which account, how much and which side, or it is refused.

Five layouts ship to start from: a plain one, Sage 50, QuickBooks Online, Xero
and Sage Intacct. They are data and not code paths, so an organisation can
change any part of one, and a new one is a few lines. The page that sets the
layout writes a made-up file with the same code that writes the real one.

### Making a file, and saying it went in

- A member makes a file from the records they tick, or from everything ready up
  to a day, up to 500 records. From then on those records are in that file and
  in no other, and their lines are fixed.
- A file can be downloaded as often as needed, and is written each time in the
  layout as it is now. A package that refuses a file is a reason to change the
  layout, never what is in it. Each download is in the audit log.
- Fairfold cannot see whether it was imported, so a member says so, and can say
  that they were wrong. Until then the whole file can be taken back, and
  everything in it is ready again. The file's number, count and total stay.
- Something taken back or written off here after its file was imported shows as
  a difference, as it would with Xero. There is no reading back, so a member
  says when it was put right. What they put right is kept, so one that stands
  here again later shows as a difference again.
- The database holds these rules: what a file held never changes, a record in
  one can only wait, be sent or go with it, and an imported file cannot be taken
  back without first being marked as not imported.

### Personal data

A file names who was paid, which is in what the organisation already keeps for
seven years. The name is read when the file is written and not kept with it, so
one downloaded after somebody is erased leaves it empty. The page says how many
records that is.

## Consequences

- An organisation on any package that imports journals can use the link without
  waiting for an adapter, and without a secret on the server.
- It is more work each month than a direct link, and Fairfold takes a member's
  word for what was imported. The adapters for Sage Intacct and QuickBooks
  Online are still worth writing, and come next.
- The four packages' layouts were written from what each publishes and have not
  been imported into a live copy. The guide says to compare them with the
  package's own template, names what to check in each, and says to try one small
  file first.
- QuickBooks Online wants a customer or supplier on lines to its own debtors and
  creditors accounts. A journal from Fairfold has none, so the guide says to use
  other accounts.
