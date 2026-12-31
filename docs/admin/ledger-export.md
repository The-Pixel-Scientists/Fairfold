# Ledger export

Payments keeps its own record of who was paid, when and how much. Your
finance system keeps another. The ledger export lets the two agree without
anyone retyping a figure: you give Fairfold the codes your finance system
already uses, and Fairfold writes a CSV file in whatever layout your finance
system imports.

## Who can do what

| Task | Permission | Roles that have it |
| --- | --- | --- |
| Download an export, read references | View payment requests and payment runs | Prepare payments, Approve payments, Release payments |
| Add or change a payee or payment reference, save the layout | Make payment runs | Prepare payments |
| Add or change a grant's reference | Record decisions | Programme manager |

Each export is recorded in the [audit log](audit-log.md) with its dates and
the number of rows, because the file holds payees' names. Each change to a
reference or to the layout is recorded too, with the old and new values.

## Finance system references

A reference is the code your finance system knows something by. There are
three kinds:

- **Payee reference**, such as a supplier or vendor number. Set it on the
  payee's page, in the **Finance system reference** panel.
- **Grant reference**, such as a project or cost centre code. Set it on the
  grant's page, in the **Finance system reference** panel under the award.
- **Payment reference**, such as a ledger transaction id. Set it against a
  payment in the export's preview, once your finance system has booked it.

A reference is 1 to 60 characters. It starts with a letter or a digit and
may then hold letters, digits, spaces and `. / _ : # -`. No two payees may
share a reference, and no two payments may. Leave the box empty and save to
take a reference away.

A payee with a reference cannot be merged into another record, just as one
with payments cannot. Take the reference away first if the merge is right,
then add it to the record you keep.

## Making an export

1. In the main navigation, choose **Payments**, then **Ledger
   export**.
2. Under **Make an export**, choose **Payments made** or **Commitments due**.
3. Fill in **From** and **To**. The span can be up to five years.
4. Choose **Make the export**. The page shows how many rows the file holds
   and their total, and how many carry a grant reference. A table previews
   the first 100 rows.
5. Choose **Download** to save the file. It is named for what and when, such as
   `ledger-payments-2027-04-01-to-2028-03-31.csv`.

**Payments made** lists every payment the bank paid between the dates, by
the date paid, and every repayment a grantee made in those dates, by the date
the money arrived, as a negative amount. A payment the bank sent back stays
on the day it was paid, and has a line of its own, "Returned", on the day it
came back, as a negative amount, so your finance system can reverse it. A
day's payments come before what came back that day. **Commitments due** lists every instalment of an
accepted grant that is due between the dates and not yet paid, by the date
due. A grant that is closed, or whose offer was withdrawn, drops out.

One file holds at most 20,000 rows. If more match, the page says "Not every
row is in this file": choose a shorter span and export the rest separately.

## Choosing the layout

Under **Layout of the file**, choose the columns your finance system expects, in its
order. Use **Up** and **Down** to move a column and **Remove** to drop it,
and pick from **Add a column** to put one back. Then choose how **Dates** and
**Amounts** are written and whether to start the file with a row of column
headings, and choose **Save layout**. Every export after that uses it. Until you save one,
the export uses the shipped layout: Date, Type, Amount, Currency, Payee,
Payee reference, Grant reference, Payment reference and Payment id.

### Columns

| Column | What it holds |
| --- | --- |
| Date | The date paid for a payment, the date due for a commitment. |
| Type | "Payment", "Returned" for a payment the bank sent back, "Repayment" or "Commitment". |
| Due date | When the payment was or is due. |
| Paid date | When the bank paid it, or the money came back or the repayment arrived. Empty for a commitment. |
| Amount | With decimals, or in pence or cents, as chosen. A return or a repayment is negative. |
| Currency | The three-letter currency code, such as GBP. |
| Payee | The name of the organisation or person paid. A payment keeps the name they had when its run was made, even if they have been renamed since. |
| Payee id | Fairfold's id for the payee. |
| Payee reference | Your finance system's code for the payee. |
| Grant id | Fairfold's id for the grant, where the payment is for one. |
| Grant reference | Your finance system's code for the grant. |
| Instalment id | Fairfold's id for the grant's instalment. |
| Payment id | Fairfold's id for the payment. Empty for a commitment not yet sent. |
| Payment reference | Your finance system's code for the payment, or the reference recorded with a repayment. |
| Basis | "Liability" or "Contingent" for a commitment. Empty for a payment. |
| Status | "Paid", "Came back" for a return, "Received" for a repayment, or where a commitment stands: "Not sent", "Waiting" or "In a payment run". |

A column is empty where it does not apply, or where no reference is saved
yet. Fairfold's ids never change, so they are the safest thing to match on
when a reference is missing.

The reference a payment has on your bank's statement comes from its Payment id: FF,
then the id's first ten characters in capitals, without the hyphen. For
`e2027836-47aa-4c1e-9d55-0f2b7c3a1d90` it is `FFE202783647`. The CSV file you download
from the payments ledger itself has it written out, beside the payment's number in
your [accounts package](accounts-package.md).

### Dates and amounts

| Setting | Choices |
| --- | --- |
| Dates | Year first, like `2027-03-31`, or day first, like `31/03/2027` |
| Amounts | With decimals, like `1250.00`, or in pence or cents, like `125000` |

Amounts are in the currency the row names, with the decimal places that
currency has: none for yen, whichever you choose. They have no thousands
separators or currency symbols, so any ledger reads them as numbers.

## The file itself

The file is plain CSV (RFC 4180) in UTF-8:

- Lines end with a carriage return and a line feed.
- A field that holds a comma, a double quote or a line break is wrapped in
  double quotes, and any double quote inside it is doubled.
- A text field that starts with `=`, `+`, `-`, `@`, a tab or a carriage
  return gets an apostrophe in front, so a spreadsheet shows it as text
  instead of running it as a formula. Amounts are never changed this way.
