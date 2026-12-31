# Bringing data in

Use **Bring data in** to move records from the system you use today, or used
before. You need a CSV file from it, which almost every system can export. The
first file adds your records. A later file from the same system updates them,
so you can run both side by side until you are ready to switch.

## Who can use it

The Administrator and Programme manager roles can open the page. A role of your
own can too, once it has the right "Bring data in from other systems". What someone may bring in depends on their other rights:

| To bring in                | They need the right                     | And this tool switched on |
| -------------------------- | --------------------------------------- | ------------------------- |
| Organisations and people   | Import organisations and people         | CRM                       |
| Applications and decisions | Load grants history from another system | Grants                    |
| Payments made              | Load grants history from another system | Grants                    |

Everyone who can open the page sees every past import, with who ran it and how
many rows it added, changed and refused. It never shows what a row held.

Three tools bring in lists of their own, once the people and organisations are
here: members in [Membership](membership.md#bring-in-the-members-you-have),
volunteers in [Volunteers](volunteers.md#bring-in-the-people-who-volunteer-already)
and gifts in [Fundraising](fundraising.md#from-a-file).

## The order to work in

1. **Organisations.** Everything else looks for them.
2. **People.**
3. **Applications and decisions**, one programme at a time.
4. **Payments made**, which look for their application.

Try a file of ten rows first. It shows you which columns need attention before
you do the other four thousand.

## Name the system

Under **Systems you bring data from**, choose **Add system** and give it the name
your team uses, such as "Old grants database". You can also name it as you start
an import.

Each record keeps its reference in that system, which is how the next file finds
it. The reference is whatever your old system calls each record's id or number.
Include that column in every export, even if nobody looks at it.

You can rename a system at any time. You can remove one only while no record,
import or matching uses it.

## Match the columns once

When you choose a file, Fairfold guesses which column holds each field. Check
each one. Two more things may need an answer:

- **What the file's words mean.** If your old system says "Reg. charity", choose
  **Registered charity** beside it. A word with no match has its rows refused.
- **What is true of every row.** If the file has no column for the country, for
  example, choose it once.

Tick **Save this matching for the next file** and give it a name. The next file
with the same headings is matched for you, whatever order its columns are in. To
change a matching, match a file and save it under the same name.

A matching holds your column headings and the words your system uses. It never
holds a record.

## Read the trial run

Nothing is saved when you upload a file. You first see what every row would do:

| Row says             | What it means                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------- |
| **New**              | It would add a record.                                                                       |
| **Changes**          | It matches a record by its reference. The row shows each value now and what it would become. |
| **No change**        | It matches a record that already says the same.                                              |
| **Likely duplicate** | It has no reference here, and looks like a record you have. You choose what to do.           |
| **Refused**          | It cannot be saved. The row says which field and why. Fix the file and import it again.      |

For applications and payments, the page counts the rows that are ready, those
already in Fairfold and those with a problem.

[Import from a CSV file](../../modules/crm/docs/csv-import.md) has the detail for
organisations and people: every column, every message and what to do about it.

### People with no email address

Leave the cell empty. They are added without one and are not emailed. If a
record here has a similar name, the row says **Likely duplicate**, so check it.
You can add an address later on the person's page in CRM, or with another
import. While they have no account you can correct it on that page. Once they
have one, only they can change it.

## Before you confirm

An import cannot be undone, and there is no way to delete or archive a record
that was added by mistake. You can only correct it, or
[merge it into another](../../modules/crm/docs/duplicates-and-merging.md). So
check that it is the right file, and read the trial run first.

## Run it again later

Export the file again and import it the same way. Rows are matched by their
reference.

- **A blank cell changes nothing.** A file cannot empty a field.
- **Some things are never changed by a file:** a person's email address once the
  record has one, and a charity or company number the record already
  has. The row tells you when the file says something different.
- **If a colleague changes a record between the trial run and your
  confirmation,** that row is left alone and counted. Import the file again to
  look at it afresh.
- **If someone has put a value right by hand here,** and the file still says
  something else, the file would undo their correction. The row says when it was
  changed by hand, and you can leave that row out.
- **Applications and payments do not change once loaded.** A row that says
  something different is refused, and the message names the field. One thing is
  added: a decision made since, on an application you loaded without one.

Only dates, outcomes and amounts are compared for applications and payments. If
an answer or a title has changed in your old system, a later file does not
bring that in.

## Before you erase someone

Your old system may still hold a person you have erased here. A later file with
them in it would add them again, because Fairfold no longer knows who they were.
Remove them from the old system first, or from the file.

## What is recorded

Naming a system, saving a matching, starting an import, opening its rows and
confirming it are all in the [audit log](audit-log.md). So is each record it adds
or changes, with the names of the fields and not their values.
