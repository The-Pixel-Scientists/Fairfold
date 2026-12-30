# Exports

Choose **Data** in the main navigation to download your data in open formats.
The page offers two downloads. Only awards you have released are included, and
neither holds personal details unless you turn
[personal data](#personal-data-in-your-warehouse) on for your warehouse. Lists and board packs download from their
own pages: see [Lists as CSV](#lists-as-csv) and [Board packs](#board-packs).

## Who can download

| Download           | Permission           | Roles that have it |
| ------------------ | -------------------- | ------------------ |
| 360Giving file     | Export grants data   | Administrator      |
| Warehouse snapshot | Export the warehouse | Administrator      |

To choose which programme or round goes in the 360Giving file, you also need
the **Programme manager** role. Without it the page says "You cannot choose a
programme or round".

Anyone without either permission sees "You cannot download data".

Both downloads are recorded in the [audit log](audit-log.md). Neither asks you
to confirm it is you again.

## The 360Giving file

Save your [publisher details](publishing-360giving.md) first.

1. Under **360Giving file**, find **Download**.
2. In **Awards to include**, choose all of a programme's rounds, or one round.
3. Choose **Download 360Giving file**.
4. The page says how many grants it saved and the file's name, such as
   `360giving-community-spaces-fund-all-rounds.json`.

### What is in the file

One grant for each released award: an accepted decision whose release has
happened. Each grant has:

- an identifier built from your prefix;
- the round's title and the programme's summary;
- the amount and the date it was awarded, in your time zone;
- the recipient's name and identifier, with its charity or company number
  where there is one;
- your funder identifier and name, and the programme title.

### What is left out

- anything an applicant wrote;
- contact names, email addresses and phone numbers;
- scores, comments and notes;
- awards that have not been released.

### Check the identifiers

The page shows a summary. If any recipient's identifier has not been verified
by someone on your staff, it lists them under a heading such as "2 recipients
have an identifier nobody has verified" and says "Check these before you
publish the file." A recipient with no identifier at all is published under
your prefix and appears in the same list.

A file holds at most 5,000 grants. If you have more, choose one round at a
time.

If the programme or round has no released awards, the page says, for example, "Community Spaces Fund,
all rounds has no released awards yet". Release decisions first. See [Releasing decisions](releasing-decisions.md).

## The warehouse snapshot

One SQL file with a copy of your data as it stands now, and every earlier
version of each row that Fairfold has kept since the first snapshot. Load it
into PostgreSQL 16 or later to ask your own questions. It does not update.
Download a new one when you want fresh numbers.

1. Under **Warehouse snapshot**, choose **Download warehouse snapshot**.
2. The page says "Saved" with the file's name.

### What is in the snapshot

- organisations, and people without their names or contact details;
- programmes, rounds, and the applications made to them, without their
  answers;
- scores, without reviewers' comments;
- the awards you have released, as commitments;
- a date table that follows your financial year;
- each organisation's verified charity, company and other register numbers,
  so you can join your own data to it.

Tables are named for what they hold: `dim_` for things such as organisations,
`fct_` for events and amounts such as awards, `brg_` for links between two
things and `agg_` for totals worked out in advance.

**Show the tables** lists each table and what it holds.

### What is left out

- names, contact details and addresses, unless personal data is on;
- equality monitoring answers and other special category data, always;
- anything an applicant wrote;
- decisions that have not been released.

If your data makes a file over 50 MB, the page says so and asks you to contact
the operator for a copy.

How to load the file is in
[Load the warehouse snapshot into PostgreSQL](../self-hosting/warehouse-snapshot.md).

To bring something your analysts worked out back into Fairfold, see
[Figures from your own warehouse](figures-from-your-warehouse.md).

## Personal data in your warehouse

Off unless you turn it on. You need the **Set up feeds to your own warehouse**
permission.

1. Under **Personal data in your warehouse**, choose **Turn on personal data**.
2. Read the warning, tick the box and choose **Turn on personal data** again.
   Fairfold may ask you to confirm it is you.

Your feeds and the snapshot then also hold people's names, email addresses and
phone numbers, and organisations' addresses. Everybody who can read your
warehouse can read them, so update your privacy notice first.

**Turn off personal data** stops it, and every feed runs once to empty those
tables. Files already downloaded and copies made in your warehouse are yours to
delete. The panel lists who turned it on or off, and when, and so does the
[audit log](audit-log.md).

## Lists as CSV

Most lists in the console, such as submissions, grants, payments and team
members, have **Download CSV** above the table. The file holds the rows the
list shows with your filters and search applied, in the columns the list
offers for download. You need the **Download lists as CSV** permission.

Every download is recorded in the [audit log](audit-log.md), with the list
and how many rows it held.

**Export as CSV**, on a saved view in **Submissions**, is a fuller export: it
holds the view's columns, which can include applicants' answers. It is made in
the background and needs the same permission as a [board pack](#board-packs).
Fairfold asks you to confirm it is you first. It never holds equality
monitoring answers.

If you have [changed what your programme managers can do](team-and-roles.md),
your version of the role stays as you set it. Tick the permission there to add
it.

## Board packs

There are two kinds.

**From submissions.** On **Submissions**, tick the applications the board will
discuss and choose **Create board pack**. One pack holds up to 50
applications. The pack is made in the background: the page shows its progress
and a download when it is ready. You need the **Export applications as CSV and
make board packs** permission, which the **Programme manager** role has, and to
be able to read applications.

**From a meeting.** On a board meeting's page, choose **Download board pack
(PDF)**. It is built from what Fairfold holds at that moment: the meeting
and who sits on the group, the agenda with its notes, each decision with the
organisations it is about and how the vote fell, and the minutes once they are
approved. It says that a member declared an interest, but not what the
interest is.
