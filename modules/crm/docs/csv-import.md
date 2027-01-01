# Import from a CSV file

Use an import to bring organisations or people from a spreadsheet, or from
another system, into the shared record. A first file adds records. A later file
from the same system updates them. You check every row first, and nothing is
saved until you confirm.

[Bringing data in](../../../docs/admin/bringing-data-in.md) covers the whole
move from another system, grants and payments included. This page has the detail
for organisations and people.

You need the right "Import organisations and people", and CRM must be switched
on for your funder. Starting and confirming an import ask you to confirm it is
you.

## Start an import

1. Choose **Import records** in the CRM section.
2. Under **What does the file hold?**, choose **Organisations** or **People**.
3. Under **CSV file**, choose the file.
4. Leave **The first row names the columns, so it is not imported** ticked if
   your file has a header row, as the templates do.
5. If the file came out of another system, choose it under **Which system did
   the file come from?**, or name a new one. Leave **A one-off file** for a
   spreadsheet you will not import again.
6. Under **Which column holds each field?**, check each field. CRM guesses
   from the first row, or uses a matching you saved before. A field you set to
   **Not in the file** stays blank on a new record, and stays as it is on a
   record already here.
7. For a file from another system, match **Reference in that system** to the
   column with each record's id there. This is what lets the next file update
   the same records.
8. Say what each of the file's own words means, where the page asks. A legal
   form, register, country or choice that CRM does not know has its rows
   refused.
9. Tick **Save this matching for the next file** to keep all of this under a
   name.
10. Choose **Upload and check the file**.

The file is checked for viruses and stored, and the import's own page opens.
Every step also has an API route.

## Get the template

Two templates match the columns CRM can import. Each holds invented example
rows only: names such as "Riverbank Community Garden", the example address
`example.org`, the postcodes `ZZ1 1ZZ` to `ZZ3 3ZZ` and the company number
`ZZ000001`. None of them is a real record. Delete the example rows before you
add your own.

- [Organisations template](csv-import-template.csv)
- [People template](csv-import-template-people.csv)

One import holds one kind of record. Import organisations and people in
separate files.

Your file may order its columns any way you like. The import reads columns by
number, as you map them, and skips the header row, so the header words are for
you. Keep the template's names so the mapping is easy to read.

## Prepare the file

- Save it as CSV in **UTF-8**. A byte order mark at the start is fine. Commas
  separate columns. Put a cell in double quotes if it holds a comma, a quote
  (write it as two quotes) or a line break.
- Keep it under 5 MB, 5,000 rows and 50 columns.
- Blank lines are ignored.
- Each row is checked by the same rules as a record typed into the shared
  record, so a value that works there works here.

### Columns for organisations

| Column              | Required       | What to enter                                                                                                                                                                        |
| ------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`              | Yes            | The organisation's name. Up to 200 characters.                                                                                                                                       |
| `legal_form`        | Yes            | A code or its words, in any case. See the list below.                                                                                                                                |
| `address_line1`     | Yes            | Up to 100 characters.                                                                                                                                                                |
| `town`              | Yes            | Town or city. Up to 60 characters.                                                                                                                                                   |
| `postcode`          | Yes, in the UK | A UK postcode, such as `SW1A 1AA`. Spaces and case do not matter. Outside the UK it may be blank.                                                                                    |
| `address_line2`     | No             | Up to 100 characters.                                                                                                                                                                |
| `country_code`      | No             | Two letters, such as `GB`. Blank means `GB`. A postcode outside the UK is checked more loosely.                                                                                      |
| `website`           | No             | A link that starts with `https://` and has no user name or password.                                                                                                                 |
| `identifier_scheme` | No             | One of `GB-CHC`, `GB-SC`, `GB-NIC`, `GB-COH` or `GB-MPR`, or the code of a register outside the UK from the [org-id.guide](https://org-id.guide/) lists, such as `US-EIN`. Any case. |
| `identifier`        | No             | The number, in the format of its register. Needs a scheme. A number on a register outside the UK has up to 40 letters, digits, dots, slashes, brackets, underscores and hyphens.     |

Legal forms:

| Code                                   | Words                                      |
| -------------------------------------- | ------------------------------------------ |
| `registered_charity`                   | Registered charity                         |
| `charitable_incorporated_organisation` | Charitable incorporated organisation (CIO) |
| `company_limited_by_guarantee`         | Company limited by guarantee               |
| `community_interest_company`           | Community interest company (CIC)           |
| `community_benefit_society`            | Community benefit society                  |
| `unincorporated_group`                 | Unincorporated group or club               |
| `public_body`                          | Public body                                |
| `other`                                | Other                                      |

An import carries at most one identifier for each organisation. Add more to the
record afterwards.

If the file has no column for the legal form, the country or the register, you
can choose one for every row instead.

### Columns for people

| Column        | Required | What to enter                                                                                |
| ------------- | -------- | -------------------------------------------------------------------------------------------- |
| `given_name`  | Yes      | Up to 100 characters.                                                                        |
| `family_name` | Yes      | Up to 100 characters.                                                                        |
| `email`       | No       | A valid email address. Empty for someone who has none, who is then not emailed.              |
| `phone`       | No       | Digits, spaces, brackets and hyphens, with an optional leading `+`, holding 10 to 15 digits. |

### Your own fields

A file can also fill the fields your funder added to organisations or people
under **Settings**. They are listed below CRM's own, under **Your own fields**.

- A field with choices takes a choice's name, or a word you match to it. For a
  field that takes several, separate them with `;`.
- An amount may have a currency sign and commas for thousands: `£1,250.50`.
- A date with the year first, such as `2020-04-03`, is always read correctly.
  For any other, say whether the day or the month comes first. A year of two
  digits is refused.
- Yes and no may be `yes`, `y`, `true` or `1`, and `no`, `n`, `false` or `0`.

### When the file has a reference

- A row whose reference is already on a record updates that record. It needs
  only the reference and whatever has changed.
- A new record still needs every required field.
- The same reference twice in one file is an error on the second row.
- Two systems may use the same number, since each reference belongs to its
  system.

## Check the file

While the file is read, the page says "Waiting to check the file" or "Checking
the file", and refreshes by itself every few seconds. When it is ready, the
page says "Checked. Nothing has been saved yet" and counts the rows of each
kind. **Rows to show** narrows the table to one of them.

- **New.** The row would create a record.
- **Changes.** The row's reference is on a record already here. The row shows
  each new value beside the one it would replace.
- **No change.** The row matches a record that already says the same.
- **Likely duplicate.** The row looks like an existing record, and a link
  opens it. See [Duplicates and merging](duplicates-and-merging.md) for how
  records are matched.
- **Refused.** The row says what to fix, in the form "Row 4, postcode:
  Correct this value in the file so it is in the expected format." These rows
  are always left out.

A value under **Changes** that says "changed by hand" was put right in Fairfold
after the last import wrote it, so the file may be about to put an old value
back. Changes made before version 1.2.3 are not marked. To keep what the record
says, choose **Leave it out** for that row. The whole row is left out, so put
the file right as well if you want its other changes.

A row may also carry a note. An import adds an email address to a
record that has none, and never changes one that is there,
which they may sign in with, or a registered number the record already has, so
the row says when the file holds a different one. Change it on the record if
the file is right.

Row numbers are the row's place in the file, counting the header row. A
message never repeats your value.

Opening the rows is a sensitive read. It writes the audit event
"crm.import.previewed", because the rows hold personal details.

### Row errors

| Message                                                               | What it means and how to fix it                                                                                                                       |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fill in this field in the file.                                       | A required column is empty. Fill it in.                                                                                                               |
| Shorten this value in the file.                                       | The value is longer than the field allows.                                                                                                            |
| Correct this value in the file so it is in the expected format.       | The value is not valid, such as a postcode, email address, website, phone number or identifier that fails its register's format.                      |
| Change this value in the file to one from the list of allowed values. | A legal form, identifier register or country is not one the import knows.                                                                             |
| Remove line breaks and hidden characters from this value in the file. | The cell holds a line break or an invisible character.                                                                                                |
| Remove the =, +, -, @ or tab at the start of this value in the file.  | The cell starts like a spreadsheet formula. See below.                                                                                                |
| Remove the repeated row from the file.                                | An earlier row has the same email address, or the same name and phone number with no address (people), or the same name and postcode (organisations). |

A row shows at most one error for each field.

### Cells that start like a formula

A cell that starts with `=` or `@`, a tab or a carriage return, or with `+` or
`-` followed by anything other than digits, spaces, brackets and hyphens, is
refused. A phone number such as `+44 7700 900001` is fine.

The import does not treat such a cell as text. It gives the row the formula
error above and does not store the cell's value, so a spreadsheet program
cannot run it as a formula if the data is exported later. Remove the leading
character and upload the file again.

### If the whole file fails

The page says "The file could not be used" and why. Fix the file and start a
new import.

| Message                                                                                      | What to do                                                                        |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| The file could not be read. Check that it opens in a spreadsheet, then upload it again.      | Open it, save it again as CSV, and retry.                                         |
| The file is not a CSV file. Save it as CSV from your spreadsheet, then upload it again.      | Save as CSV in UTF-8. A file that is not UTF-8, or has a stray quote, fails here. |
| The file is larger than 5 MB. Split it into smaller files and upload each one.               | Split the file.                                                                   |
| The file has more than 5000 rows. Split it into smaller files and upload each one.           | Split the file.                                                                   |
| The file has more than 50 columns. Remove the columns you do not need, then upload it again. | Delete columns you do not import.                                                 |
| The file has no rows to import. Add the records below the header row, then upload it again.  | Add rows.                                                                         |

## Confirm the import

1. Read the counts. You cannot fix a row on screen. To import a corrected row,
   fix your file and upload it again.
2. If some rows are likely duplicates, choose what to do with them under **Rows
   that look like a record already here**: "Skip them" (the default), "Update
   the records they look like" or "Add them as new records". You can choose
   differently for one row, in the table. There you can also leave out a row
   that would change a record.
3. Choose the button that says what will happen, such as **Add 5 organisations
   and update 2 organisations**.
4. Confirm it is you when asked.

Nothing is saved before step 4, and nothing can be undone after it. A record
added by mistake cannot be deleted or archived, only corrected or merged into
another. The screen says: "An import does not verify
numbers, change an email address, merge records or send anything."

When it finishes, the page says what it did and the table shows what became of
each row. Choose **Open records** to see them.

If a colleague changed a record after the check, its row is left alone and
counted. Import the file again to see it compared with the record as it is now.

Confirming is all or nothing. If anything fails, nothing is saved and you
can confirm again. Confirming a finished import is refused with "This import is
not ready to confirm. Wait for the check to finish, or start a new import if it
failed."

## What an import does and does not do

- **A named member confirms.** No timer or job confirms an import.
- **Identifiers arrive unverified.** An import never verifies one. See
  [Verify an identifier](verification.md).
- **Nothing is linked or merged.** An import never links a person to an
  organisation, merges records, records consent or creates an account. It
  sends nothing.
- **Each record is audited.** Every record added or changed writes an audit
  event, such as "party.organisation.created" or "party.person.updated", with
  your name and the field names, never the values. The import itself writes
  "crm.import.started" and "crm.import.confirmed", with ids and counts only.
  The record's own **Value history** says what each value was, who confirmed the
  import, and that it was an import.

## Run the same file again

- **With a reference,** rows find the records the first run made. Those that
  say something new are changes, and the rest are left alone. A blank cell
  never empties a field.
- **Without one,** the check is all that protects you. The records the first
  run made are found as likely duplicates and skipped, as long as you keep the
  default. A record the rules in
  [Duplicates and merging](duplicates-and-merging.md) do not catch would be
  added twice.

If you imported a file before you had a reference column, export it again with
one. Choose "Update the records they look like" for the likely duplicates, and
each record keeps its reference from then on.

Within one file, a repeated row is an error, as above.

## How long import rows are kept

Import rows hold the cells from your file, which are personal data. The
platform keeps a row for at least 30 days after its import last changed. An
import record, which shows who imported what and keeps the uploaded file, is
kept for at least 90 days, and is removed once none of its rows are left. An
administrator may set longer times, up to 90 days for rows and 366 days for
import records. No one can set them shorter than the minimum.

The platform has a retention routine that removes expired rows and writes an
audit event each time. Ask your operator to confirm it runs on your
deployment. If a person is erased, the cells of every import row about them are
emptied. The other system may still hold them, and a later file would add them
again, so remove them there first. The records the import created are kept as long as any other record.

## Rules restated

- **Tenant isolation.** You see only your funder's imports and rows.
- **Audit.** Starting, reading and confirming an import, and each record it
  adds or changes, are audited.
- **Humans decide.** A member starts and confirms every import.
- **Retention.** As above, set by the field classification map.
