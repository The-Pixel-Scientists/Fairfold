# Duplicate flags

A duplicate flag says that two records look alike, so a person should take a
look. That is all it says. It does not say the records are the same, and it
never changes anything.

## What a flag never does

- It never blocks or delays a submission.
- It never rejects, scores or changes an application.
- It never links or merges records.
- It is never shown to the applicant.

A flag holds two record ids and the reason it was raised. It holds no names,
emails, phone numbers or bank details.

## The four reasons

The panel says why each flag was raised.

| The panel says                                      | What it means                                                                    |
| --------------------------------------------------- | -------------------------------------------------------------------------------- |
| Shares a verified identifier with another record    | Two records have the same identifier, and staff have verified it                 |
| Has a similar name to another record                | Two records have names, and sometimes postcodes or organisations, that are alike |
| Shares a contact email or phone with another record | Two records give the same contact email or phone                                 |
| Has the same bank details as a named payee          | Payments holds the same account for both                                         |

A number someone has only typed, such as a charity number nobody has
verified, never raises a flag. Typing a number never links anyone.

## See the possible duplicates for an application

You need "Review and dismiss duplicate application flags".

1. Open the application's **Due diligence** page.
2. Read the **Possible duplicates** panel. It says "Flags are advisory" and
   lists each flag with **Why it was flagged**, when it was **Raised** and
   its **Status**: Open or Dismissed.
3. Choose **Review in duplicates** to look at the two records in the CRM.
   There you decide whether they are the same.

Where there are none, the panel says "No possible duplicates found for this
application."

Flags are worked out when you open the panel, from the records as they are
then. If you change a record, the flags change with it.

## Dismiss a flag

When a flag needs no action, dismiss it with a reason. You need "Review and
dismiss duplicate application flags".

1. Choose **Dismiss** beside the flag.
2. Choose why: they are different organisations, they are different people,
   they are related but separate records, or it is a duplicate that is
   allowed.
3. Choose **Dismiss flag**. The panel says "Flag dismissed."

A dismissed flag stays in the list with its **Status** as Dismissed, the
reason and the date. It comes back dismissed whenever the same two records
match in the same way. A dismissal cannot be undone, and it changes neither
record. It is recorded in the audit log under your name.

## Merging records

Merging two records is done in the CRM, not here. Due Diligence only
points to the records.

## Payees who share bank details

Where [Payments](../../finance/README.md) is on, Due Diligence says when the
same account is on file for two payees. That can be ordinary: charities share
a treasurer, and one can hold money for another. It can also mean someone has
changed a payee's details to their own, so it is worth a phone call.

1. In Due Diligence, open **Shared bank details**. The Overview also counts
   the pairs nobody has looked into.
2. Read the two names, and when the second of them came to have the account.
3. Ask each payee whose account it is, using contact details you already hold.
4. Choose **Dismiss** and give a reason: they share the account on purpose,
   they are related but separate records, or it is a duplicate that is
   allowed.

The same pair shows on both organisations' **Possible duplicates** panels.
Dismissing it in one place dismisses it everywhere.

Nothing is held while you ask. To stop a payment, leave it out of the next
run in Payments.

The page never shows the account. Payments compares a fingerprint of the
details, made when they were typed in, and opens nothing that is sealed
([ADR 0043](../../../docs/adr/0043-payee-bank-details-and-payment-controls.md)).
Details that were turned down or withdrawn before anyone approved them are
left out. The comparison never crosses from one funder to another.
