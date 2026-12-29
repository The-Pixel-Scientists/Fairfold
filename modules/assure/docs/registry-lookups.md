# Registry lookups

A registry lookup copies what a public register says about an organisation, so
you can read it beside the application. It never decides anything.

## Which registers are covered

| Register           | Covers                         |
| ------------------ | ------------------------------ |
| Charity Commission | Charities in England and Wales |
| Companies House    | Companies in the UK            |
| OSCR               | Charities in Scotland          |
| CCNI               | Charities in Northern Ireland  |

Each register has to be set up once, by whoever runs your servers. Until then
the panel says "This register is not set up. Ask whoever runs this service to
set it up." The Charity Commission and Companies House each need a key. OSCR
and CCNI need the address of a file, [as below](#set-up-the-scottish-and-northern-irish-registers).

A lookup uses a number the organisation record already holds, such as a charity
number. You cannot type a number into a lookup. Where a record has a number
that nobody has looked up, for example because the register was set up after
the application came in, the panel offers **Look up** beside it.

### What is different about OSCR and CCNI

Neither has a service that answers one question at a time, so the software
downloads the whole register each morning and a lookup reads that copy. The
panel says which day's download it read. It holds no address, because the one
a small charity gives can be a trustee's home, and neither file names trustees.

A charity that has left the Scottish register shows as **Removed**, with the
day it left, where the file of former charities is set up as well. Without that
file it reads the same as a number the register has never had.

## Read an organisation's registry details

You need "View registry lookups and officers".

1. Open the organisation's registry details. The **Registry details** panel
   shows one section for each register that applies.
2. Read the line under the register's name, for example "From the Charity
   Commission register. Fetched 3 December 2026 at 14:05."
3. Read the details.

The details are:

- **Registered name**
- **Number**
- **Status**: Registered, Removed, Active, Dissolved, In liquidation or Other
- **Registered on**, and **Removed on** where it applies
- **Registered address**
- **Latest accounts**: the year ending, with income and spending where the
  register gives them
- **Accounts overdue**: for companies only

Where a register has no entry for the number, the panel says so. Check the
number on the organisation record, then refresh.

## See officers and trustees

Choose **Show** followed by the number of officers and trustees. The panel
lists each name with a role: Trustee, Director, Secretary, Person with
significant control or Other role. It shows names and roles only.

### Link an officer to a person

You need "Link registry officers to people". A sanctions match on an officer
can only be decided as Not a match until the officer is linked to the person
they are in your records.

1. Open the list of officers and trustees.
2. Choose **Link to a person** beside the officer.
3. Search your records by name and choose the person. Check it is the same
   person first.
4. Choose **Link to** followed by their name. The officer then shows
   **Linked to a person**, with **Open the record** if you can read CRM
   records.

A link cannot be changed once made. It is recorded in the audit log under
your name, with the person as the subject.

Officers' and trustees' names are personal data. Opening the list is recorded
in the audit log, so open it only when you need it. A registered address can
also be a home, so it is classed as personal data too.

## How fresh the details are

The panel shows a dated copy, not a live view. Each register section says where
the copy came from and when it was fetched.

- A copy more than 30 days old shows an **Out of date** tag.
- A scan looks up again any copy older than 30 days. It starts at most 50
  lookups each time it runs, so a big backlog takes more than one scan.
- If a register cannot be reached, nothing is stored and the last good copy
  stays.

## Refresh registry details

You need "Refresh registry lookups".

1. In the register's section, choose **Refresh registry details**.
2. The panel says "Lookup started" and checks for the new copy. This can take
   a minute.
3. When the copy arrives, the panel says the register's details are up to date.
   If it has not arrived after about 30 seconds, the panel says to check again
   in a few minutes.

## Set up the Scottish and Northern Irish registers

This is for whoever runs the servers. Give the worker the address of each file:

| Setting                        | The file                                                      |
| ------------------------------ | ------------------------------------------------------------- |
| `TPS_OSCR_REGISTER_URL`        | The Scottish Charity Register                                 |
| `TPS_OSCR_FORMER_REGISTER_URL` | Charities that have left it. Optional, and only with the first |
| `TPS_CCNI_REGISTER_URL`        | The register of charities in Northern Ireland                 |

OSCR publishes both of its files on
[Download the Scottish Charity Register](https://www.oscr.org.uk/about-charities/search-the-register/download-the-scottish-charity-register/),
and CCNI's search page has a download of the whole register. Copy the link the
download button uses. Both are published under the Open Government Licence,
which asks you to credit the regulator; OSCR also asks that its register is not
used for direct marketing.

The worker downloads them at 06:30, UK time. Each address must be `https`, and
the worker connects to that host only. The file may be a CSV or a zip holding
one CSV, up to 160 MB.

A file is checked whole before it replaces the copy in use. It is refused, and
the last good copy stays, when a column is missing, a row does not fit, a
charity appears twice, or it holds far fewer charities than it should or than
the last one did. A refused or failed download shows as a failed
`assure.register_refresh` job. These are the columns it looks for, by name:

| What              | OSCR                                                        | CCNI                            |
| ----------------- | ----------------------------------------------------------- | ------------------------------- |
| Number            | Charity Number                                              | Reg charity number              |
| Name              | Charity Name                                                | Charity name                    |
| Status            | Charity Status                                              | Status                          |
| Registered        | Registered Date or Registration Date                        | Date registered                 |
| Left the register | Ceased Date, in the file of former charities                | Date removed, if there is one   |
| Year end          | Year End                                                    | Date for financial year ending  |
| Income            | Most recent year income, or Income                          | Total income                    |
| Spending          | Most recent year expenditure, or Expenditure                | Total spending                  |

If a regulator renames a column, the job fails rather than guess. Report it as
an issue, with the new heading.

## What a lookup never does

- It never links an applicant to an organisation.
- It never marks an identifier as verified. Verification is a separate action
  by staff in the organisation record.
- It never changes the organisation record.
- It never approves, rejects or scores an application.

A lookup is for staff only. Applicants are never told whether a register knows
their number.

## How long copies are kept

Registry copies are kept for 6 years from the day they were fetched. Officers'
and trustees' names go sooner, 12 months after the lookup that found them. A
nightly job deletes each when its time is up, and you cannot change either
period.

A copy over 12 months old therefore names no officers, and the panel says so.
Screening cannot compare names it does not have, so refresh the registry details
before you screen. A copy is normally looked up again long before then, so this
is most likely where a register is no longer set up or cannot be reached.

An officer linked to a person on a
[legal hold](../../privacy/docs/legal-holds.md) is kept, with the copy, until the
hold is lifted. Read
[Retention and subject access](../../../docs/admin/retention-and-subject-access.md)
before you write your own policy.

## Where it is recorded

Refreshing a lookup and opening officers write audit events. They hold the
register and the outcome, never a name. See the
[audit log guide](../../../docs/admin/audit-log.md).
