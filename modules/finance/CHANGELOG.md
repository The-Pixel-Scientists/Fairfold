# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- A repayment recorded on a grant pays off what is recorded as owed on it, so the
  same money is never still owed in Payments.

## v1.2.3

### Fixed

- A cancelled payment run keeps what it held, and a payment that was in a saved
  payment file says so in any later run (migration 0630).
- A run keeps the name each payee was approved under, and says what they are
  called now.
- The warning about an account that a payment came back from stays, however the
  payment is sent again. Undoing a return keeps its day, reason and note in the
  history.
- A paid date after today is refused, in the funder's own time zone (migration
  0631).
- The wait for new bank details leaves out the days off set in Settings (migration
  0632).
- Money owed can't come to more than is left on its grant, and a debt with a
  write-off ever asked for can't be cancelled. The list says who closed each one
  and why.
- A run says which payees have new bank details waiting, which payees hold it up
  and who could approve it instead, and which payments it left out and why.
- Whoever approves bank details sees the name on the account beside the payee's,
  where their role gives the new permission for it.
- Whoever approves a payment run sees which payees match the sanctions list, or
  may.
- A payment run says when another payee has used the same account, however its
  number was written (migration 0670).
- A page left open while a colleague saved the same record is told so before its
  own save goes through: money owed, finance references, the ledger layout and
  the link to the accounts.
- A payment run or new bank details are offered for approval only to somebody whose
  delegated authority covers them. Anyone else is told who has to approve.
- The tabs leave out the pages somebody may not read.
- A payee's name, and what a record in the accounts package came from, are plain
  text for somebody who can't open them.

## v1.2.2

### Fixed

- A refused gift whose currency was changed is sent to the accounts package again
  in the new currency (migration 0594).

## v1.2.1

### Added

- The payments ledger says which day each payment left the bank, with a filter
  for those not matched yet, and **Match to your bank** lists them.
- Matches made more than 90 days ago can be found by date and undone.
- One reference follows a payment. The one on the bank's statement is on its record in
  the accounts package, in the words sent to the package, in the search there and in
  the ledger's CSV file, which has the accounts number too. A file for the accounts
  can have a column for it.

### Fixed

- A payment the bank sent back keeps its first due date when it waits to be paid
  again, so it still counts as late.
- **Paid in the last 12 months** and the total over the payments ledger leave out
  money that came back from the bank, and say how much that was.
- **Match to your bank** shows both amounts where the bank took more or less than
  was asked for, and names a payment whose payee is on the line when the amount is
  a little out.
- A line dated more than ten days from its payment needs a tick, on the page and
  through the API (`farApart`).
- A match with no line left in the bank's file is listed, and a file that is not a
  bank's export says so.
- The audit log names every payment of a line that paid more than 20.
- A currency code in small letters is read as that currency.

## v1.2.0

### Added

- **Donations and Gift Aid** go to the accounts package, a record for each sum
  that reached the bank, coded to its fund, with any fee on a line of its own. No
  donor is named. A record whose gift has since changed shows as different.
- **Your accounts package** links straight to QuickBooks Online and Sage Intacct
  too. In QuickBooks a member signs in and picks the company. Sage Intacct gets
  journal entries, as drafts or posted (ADR 0120).
- **Match to your bank**: a CSV file from online banking shows which payments
  left the account, which did not and which may have left twice. The browser reads
  the file and never sends it to Fairfold (ADR 0122).

### Fixed

- The figures over Waiting to be paid count every payment, where they stopped at
  the first 500. Making a run says that it takes the 500 due soonest, and that the
  rest need another.
- Remittance advice leaves out of its total a payment the bank sent back, and
  names no account once its bank details are deleted.
- The link to Xero never sends a record without its fund, nor to an account that
  Xero keeps for itself.

## Up to v1.1.2

### Added

- **Money owed to you**: record what someone has to pay back, with one date or
  instalments. The page shows what is late, what to chase and what came in.
  Reminders are written from your own wording and sent by a person. A write-off
  needs a second person's approval. Money that comes in on a grant is recorded
  on the grant too.
- **Your accounts package**: link Xero, or practice accounts to try it on. See
  what is not in your accounts yet, send up to 200 records at a time, and see
  where each stands there. Programmes, funds and kinds of money owed can go to
  accounts and tracking categories of their own.
- Payments under a contract in Activities can be asked for, approved and
  released like a grant payment. In the accounts they go to an account of their
  own, never to grants.
- Home and the Payments page say when money is ready to be chased, when a
  write-off is waiting and when the accounts refused something.
- Due Diligence can ask which payees share an account. The answer names two
  payees and a time, compared by fingerprint with nothing unsealed (#396).
- Subject access exports include a payee's bank details versions, their
  approvals and checks, the payments asked for them and the run items that
  paid them. Sealed values show only that they are held.
- Erasing a payee deletes every set of their bank details that no payment
  used. Details a payment went to are kept with the payment.

### Changed

- **Export for your ledger** is now on the Payments ledger page.
- A reference with a character that is not allowed now says which are.
