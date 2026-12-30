# Matching payments to your bank

Fairfold knows which payments you recorded as paid. Your bank knows which ones
left the account. **Match to your bank**, under Payments, puts the two side by
side so you can see that each payment left once, for the right amount.

You choose a CSV file from your online banking. Fairfold finds the payments in
it, and you check each line before it is matched.

## Who can do what

| Task | Permission | Roles that have it |
| --- | --- | --- |
| See what is matched | View payment requests and payment runs | Prepare payments, Approve payments, Release payments |
| Match lines and undo a match | Make payment runs | Prepare payments |

Each match and each undo is in the [audit log](audit-log.md) with the day, the
amount and the payments. A line that paid more than 20 payments has an entry for
each 20.

## What happens to the file

The file is read in your browser. It is not sent to Fairfold, so payroll, gifts
and everything else on it stay on your computer. For each line you match,
Fairfold keeps the day, the amount and the payments it was for. It does not keep
the bank's description.

## Match a file

1. Download the account's transactions as a CSV file from your online banking.
   It can cover up to a year.
2. Open **Payments**, then **Match to your bank**, and choose the file.
3. Check the columns that Fairfold guessed. There is one for the day, one for
   money going out and one for the description. Some banks have a column that
   holds only money going out. Others have one column of amounts with a minus
   sign on what went out. Say which yours is.
4. Choose **Find the payments**.
5. Go through the lines. For each, you can choose another payment or leave it
   out.
6. Choose **Match**.

If you use more than one currency, say which one the account is in. A line in
another currency is left out, and listed with the lines that could not be read.
Fairfold knows it from the amount, such as "EUR 50.00", "50.00 eur" or "€50.00", from the
heading over the amounts, or from a column that gives each line's currency.

## How it finds a payment

- **It shows our reference.** The payment file gives each payment a reference
  that starts with FF. If your bank shows it on the line, that is the payment.
- **Same payee and amount.** The line names the payee and the amount is right,
  within 10 days of the day recorded.
- **It is the total of the run.** Some banks take a whole payment run as one
  sum. That one line is matched to every payment in the run.
- **Same amount only.** Nothing on the line names the payee, but only one payment
  has that amount around that day. Fairfold says which, and leaves you to choose
  it.
- **Names the payee, not the amount.** The line names a payee, and the amount is
  a little out, as it is when a bank takes a charge. Fairfold says by how much, and
  leaves you to choose it.
- **Same payee and amount, not the day.** The line is from 11 to 60 days from the day
  recorded. Fairfold says which payment it may be, and leaves you to choose it.

## What to look into

| What it says | What it means |
| --- | --- |
| Matched already | You matched this line before, from this file or another. It shows our reference or names the payee. |
| May be matched already | A line of the same day and amount was matched before, and nothing on this one says whether it is the same. Look for it under **Matched in the last 90 days** before you match it to anything. |
| May have been paid twice | Another line, here or matched before, already paid this payment. Ask your bank. |
| Not recorded as paid | The line is for a run that was released, and nobody has recorded that the bank paid it. Whoever releases runs does that first. |
| More, or less, than we asked for | The amounts differ, perhaps by a bank charge. Tick that you have checked it, or choose another payment. |
| Days before, or after, we recorded it as paid | The bank's day is more than 10 days from the day recorded. Tick that you have checked it, or choose another payment. |
| Matched before, and not in this file | You matched a payment to a line of these days, and this file has no line left for it. It may be from another account. If not, one line was matched twice, so undo the wrong one. |
| Payments not in this file | You recorded these as paid in the days the file covers, and no line is matched to them. They may have left a day or two later, or from another account. |

## See what is still to match

**Matched in the last 90 days** says how many payments recorded as paid are not
matched yet. Choose **Show the payments not matched** to list them. The payments
ledger has a **Left the bank** column too, a filter for payments not matched, and
the day in its CSV file.

Where the bank took more or less than you asked for, the list of matches gives
both amounts.

## Undo a match

**Matched in the last 90 days** lists each line with an **Undo** button. For one
matched longer ago, choose **Find an older match** and give the days the money
left. Undoing a match leaves the payment as it was and lets you match it again.

Matching never changes a payment, a payment run, the date you recorded or a
fund. If the date recorded for a run was wrong, the match still shows the day
the bank gave.

## What it does not do

- It does not connect to your bank. You download the file yourself.
- It does not look at money coming in. Money owed to you, gifts and membership
  payments are recorded in their own places.
- It cannot read a file where the amounts have no sign and a separate column
  says DR or CR.
- We have tested it on made-up files, laid out as we understand the large UK
  banks lay out theirs, and not yet on a real bank's file. If yours is not read properly, tell us the
  headings, and never send us the file itself.
