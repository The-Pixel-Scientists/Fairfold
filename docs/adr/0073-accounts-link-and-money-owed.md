# ADR 0073: The link to an accounts package, and money owed back

- **Status:** accepted
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner
- **Amended by:** [ADR 0102](0102-income-and-what-is-left-in-a-fund.md), which
  adds income
- **Builds on:** [ADR 0041](0041-money-and-the-finance-boundary.md),
  [ADR 0043](0043-payee-bank-details-and-payment-controls.md),
  [ADR 0010](0010-authentication-security-rules.md) and
  [ADR 0072](0072-funds-budgets-and-what-draws-on-them.md)

## Context

A payment run ends at the bank. Someone in finance then types each award and
payment into the accounts, or imports the ledger export, and finds out at the
year end which ones were missed. Money that has to come back, such as an
unspent grant or a recoverable one, is worse off: it lives in a spreadsheet
and is chased when somebody remembers.

ADR 0041 has already drawn the line. The customer's accounts package is the
book of record. Fairfold keeps no general ledger, no chart of accounts, no
VAT record and no fund balance, holds no money, and lends nothing. What the
package says is shown, and never competes with a figure of our own. This
decision says how the two parts left over from that ADR work inside it.

## Options considered

1. **Send everything by itself, as it happens.** Nothing is forgotten. But a
   grants officer's slip would reach the statutory accounts within seconds,
   and finance would spend its time taking entries back out.
2. **Keep a copy of each entry from the moment it arises, and work through
   the queue.** The copy goes stale when an award changes, and correcting it
   is bookkeeping.
3. **Work out what is ready each time it is asked for, and keep a record only
   of what a person sent or left out.**

For money owed, a loan engine with interest and balances was ruled out by
ADR 0041 and not reconsidered.

## Decision

Option 3.

### A person sends it

- Awards released, payments made, payments sent back, repayments and money
  owed since the link's start date are compared with what was sent. What is
  missing is listed as **ready**, with the account and category each part
  goes to, or with what it needs first.
- Nothing goes until someone with the permission to send presses **Send**, for
  up to 200 records at a time. The lines are fixed then. Records already in the
  accounts, or that do not belong there, are **left out** with a reason, and
  can be put back.
- Each day, and when asked, the link reads where the records sent now stand. It
  writes nothing on that visit. A payment is never marked paid, and money owed
  is never marked received, because of what the package says.
- Where the two disagree, the record says so: removed there, removed here,
  paid there with no payment here, or written off here and still owed there.
  A person decides which is right.

### What each thing becomes

| In Fairfold                | In the package                                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------------------------- |
| An award released          | A journal: grants awarded, against grants payable. If what is owed changes, another for the difference   |
| A payment                  | Money spent; or a bill when it is asked for and a payment against it, if the organisation works that way |
| A payment the bank returns | Money received                                                                                           |
| A repayment on a grant     | Money received                                                                                           |
| Money owed                 | A sales invoice, with a payment against it for each receipt                                              |

- What still depends on a condition is not a liability, so it is left out of
  the award's journal until it does not.
- Where awards are sent, a payment comes off grants payable. Otherwise it is
  the cost. An award is never counted twice.
- Money that came in for something owed on a grant is one receipt, sent once.
- A write-off is not posted. The accounts have their own way to write off an
  invoice, and the difference is shown until someone uses it.
- Tax is never worked out. Every line says it has none.
- An award in a currency that is not the accounts' own is held back, because
  a journal has no rate of its own.

### Accounts and categories

Only the package's own accounts are offered, read from it. An organisation
chooses one account each for grants awarded, work it runs itself (ADR 0074),
grants payable, the bank and money paid back. A fund, a programme or a kind of money owed can name its
own. A fund's account wins over a programme's, because it is the donor's
restriction the accounts must report. Programmes and funds may also go to the
package's tracking categories. A record whose programme or fund has no option
chosen still goes, and says it has no category.

### More than one package

A package is an adapter that answers seven questions: whose accounts, which
accounts, find or make a contact, find records by number, make a record, and
where records stand. No rule about what is sent, or when, is in an adapter.
There are two:

- **Xero**, by a custom connection. The organisation makes an app in Xero and
  gives Fairfold its client ID and secret. It belongs to one organisation, so
  there is no sign-in to pass around and no refresh token to lose.
- **Practice accounts**, which are made up and call nowhere, for trying the
  link out.

Sage Intacct and QuickBooks Online are next, in the order ADR 0041 gives.
[ADR 0088](0088-a-file-any-accounts-package-can-import.md) puts a file that any
package can import before them.

### Sending without sending twice

Every record has its own number, `FF-` and ten characters. Before making a
record the adapter asks the package for that number, and Xero is given an
idempotency key made from the record's id. A job takes 25 records. A record
the package refuses waits for a person with the package's own words. A
package that is busy is tried again when it says. Credentials it will not
accept, or six failures to reach it in a row, stop the link and say why.

Calls go through the outbound dispatcher, from the worker only. The secret is
sealed with a key made from `TPS_CONNECT_SECRET`, with its version, and is
never shown again. A server without that secret offers practice accounts
only. Linking, changing where money goes and ending the link each ask the
person to confirm it is them.

### Money owed

- A record says who owes it, how much, what kind, why, and the dates agreed.
  The kinds and the wording of reminders are the organisation's own.
- Dates agreed are kept in versions. New dates need a reason, and the old
  ones can still be read.
- What is still owed, late or due is worked out from the receipts and the
  dates, with receipts covering the oldest date first. No balance is stored.
  Nothing is ever added to the debt: no interest, no fees.
- Money that comes in on a grant is recorded on the grant in the same
  transaction, so its spending is right as well. Money from a receipt is taken
  out in Payments only.
- Fairfold says what is ready to be chased. A person reads the reminder,
  changes it if they like, and sends it. It is a message about money already
  agreed, so it does not depend on consent to hear from the organisation, but
  it goes to a named person on the shared record and never to someone erased.
- Giving up what is left takes a write-off: one person asks and says why, and
  another approves after confirming it is them. It ships with one approver.

### Personal data

A payer or payee can be a person. Subject access gives them what is recorded
as owed by them, the reminders sent to them, and the records sent to the
accounts about them. Payments records are kept through erasure for 7 years
like the payments they belong to, and the wording of a reminder and the
package's own words are cleared. The warehouse gets amounts, dates, kinds and
statuses, and no names, reasons or messages.

A contact made in the accounts package is that system's own record. Erasing
someone in Fairfold does not reach it, and the guide says so.

## Consequences

- Finance sees what has not reached the accounts at any moment, and nothing
  reaches them unseen. Someone has to press Send, and the landing page and Home
  say when there is something to send.
- What is ready is worked out from every award, payment and receipt since the
  start date on each read. That is quick for the demo's few hundred. An
  organisation with hundreds of thousands would need the sums done in the
  database.
- The Xero adapter was written from Xero's published documentation and tested
  against a stand-in that answers in the same shapes. It has not yet talked to
  Xero. That needs a real Xero organisation and a custom connection, and has to
  happen before an organisation relies on it. The parts most likely to need a
  change are the search for a contact by name and the links that open a record
  in Xero.
- A payer or payee that has been sent to the accounts cannot be merged into
  another record, as with one that has payments.
