# Reporting

Choose **Reporting** in the main navigation. It holds saved reports,
dashboards made of those reports, and emails that tell people when to look at
a report again.

## Who can do what

| Task                                                                                      | Permission                          |
| ----------------------------------------------------------------------------------------- | ----------------------------------- |
| Run reports, open dashboards shared with you, and email a report to yourself or your team | Run and view reports and dashboards |
| Create and change reports and dashboards                                                  | Set up reports and dashboards       |

The **Analyst** role has both. **Programme manager** can run and view
reports.
Change who has what under [Team and roles](team-and-roles.md).

Reports are shared across your organisation: anyone who can run reports can
open any saved report. Dashboards are not. Each one says who sees it.

A report shows a tool's records to people whose role opens them in that tool,
so somebody with no way into **Payments** gets no payment figures here either.
Opening such a report says so, and **Table to read** lists only the tables your
role opens. An analyst starts with grants, outcomes, governance, funds,
activities, fundraising, communications and the funding map. To let them report
on more, give them a role that opens the tool, under
[Team and roles](team-and-roles.md). Two kinds of record ask for more than the
tool itself: **Grants score** is for people who assign reviewers or record
decisions, and incidents are for people who can view incidents.

## Create a report

1. Under **Reports**, choose **Create report**.
2. In **Kind of report**, choose **Warehouse report** for applications,
   decisions, payments and the other tables, or **Equality monitoring report**
   for monitoring answers with small numbers hidden.
3. Give it a **Name**, and a **Description** if it helps.
4. In **Table to read**, choose the table.
5. In **Count or add up**, choose from 1 to 10 figures. **How many** counts
   rows. **Sum of amount** and the other sums add up a column. Money is
   stored in pence and shown in pounds.
6. Under **Group by**, choose a column in **First by** to break the figures
   down, then up to two more. **Nothing** takes one out. A column that holds a
   date asks for its period too: month, quarter, year, financial year, or day
   where it holds no time. A financial year starts in the month your
   organisation's year starts, April unless it is set otherwise, and reads as
   "April 2025 to March 2026". Amounts, and ids that name nothing, are not in
   the list.
7. Under **Only count rows where**, add a filter if you want some of the
   rows and not all of them. [Count some rows and not others](#count-some-rows-and-not-others)
   says how.
8. Save it. The report page shows the figures as a table and a bar chart.
   Where a report both counts and adds up money, the chart draws the money
   and the table keeps both. Where every row is in one currency, the chart
   shows its figures in that currency and leaves the currency out of each
   bar's name.

Groups show in words, so a stored value such as `in_review` reads as
"In review", and a programme, round or organisation shows by its name rather
than its id. A board, a checklist, a mailing and an event show by name too. A
person is never named in a report.

A report that reads **Grants score** leaves out the scores of any application you have
still to review, or declared a conflict of interest on, as the
[scoring pages](scoring.md#see-the-patterns-in-the-scores) do. It says so under
the figures, and a colleague who runs the same report may see different ones.

A report grouped by month, quarter, year or financial year alone shows its figures over time:
a column for each period, oldest on the left, with a row in the table for
every period from the first to the latest, including the ones where nothing
happened. Months and years are counted in your funder's time zone.
A report over time can also be grouped by **Currency**, as long as every
row it reads is in the same currency.

The period that has not finished yet is marked "so far", so a short last
column is not mistaken for a fall.

### Count some rows and not others

Each filter is a sentence you finish, such as **Due on**, **is before**,
**Today**. A row counts only when every filter is true, and a report can have
up to 10.

- For a **date**, choose a day that Fairfold works out each time the report
  runs, such as **Today**, **12 months ago** or **The start of this financial
  year**, or enter a date that stays put. Days follow your organisation's
  time zone.
- For a **status, a kind or a named record**, choose from the values your
  records hold now.
- For **money**, enter pounds, not pence.
- Any column can also be **is set** or **is not set**, such as **Settled on**
  **is not set** for instalments still to pay.

The report page says which rows it counts, under **Only rows where**.

### Money paid to grantees

To report what has actually been paid, read the **Grants payment** table,
add up **Sum of amount** and group by **Settled on, by quarter** (or month,
or year) and **Currency**. **Settled on** is the day an instalment was paid,
whichever way it went out: the day someone marked it paid on the grant, or,
for an instalment sent to Payments, the day the bank paid it. Instalments
not yet paid have no settled date and are left out of the periods.

The **Payments: payment** table holds only what was sent to Payments, with its
own **Paid on**. Use it to report on payment runs and the bank, not on
everything paid to grantees, because instalments marked paid on the grant
never reach it.

### CRM, Due Diligence, Data Protection, Communications, Organisation Profile, Funding Map and Bid Manager

**Table to read** lists every table under the tool it comes from. Some
questions these answer:

| Question                                                         | Table                           | Group by                     |
| ---------------------------------------------------------------- | ------------------------------- | ---------------------------- |
| How often did we speak to each organisation?                     | CRM interaction                 | Organisation, Kind           |
| Were rights requests answered in time?                           | Data Protection: rights request | On time, Received on by year |
| How many breaches were reported to the ICO, and within 72 hours? | Data Protection: breach         | Risk level, ICO on time      |
| How many sanctions checks did we run?                            | Due Diligence: screening        | Status, Created at by month  |
| Why did a mailing miss people?                                   | Communications: delivery        | Mailing, Status, Reason      |
| Who comes to our events?                                         | Communications: event attendee  | Event, Status                |
| Which kinds of document have run out?                            | Organisation Profile: document  | Kind, Expires on by month    |
| How long do organisations take to answer us?                     | Organisation Profile: request   | Status, Created at by month  |
| Which gaps in funding are we following?                          | Funding Map: gap                | Theme, Stage                 |
| Which funders say yes to us?                                     | Bid Manager: bid                | Funder, State                |
| Why do our bids not succeed?                                     | Bid Manager: bid                | Reason, Decided on by year   |

These tables count people and never say who: a row about a person carries no
name and no id. Anyone who reads reports sees their counts, including those
of rights requests, breaches and risk ratings by organisation, so give
**Run and view reports and dashboards** to people who may know them.

Every change to a report is kept. Its history shows what changed, by whom and
when.

## Count equality monitoring answers

An equality monitoring report counts the answers to one monitoring question
in one round, and hides every group too small to show. Making one needs the
role that sets up reports; running it needs the role that may see monitoring
totals.

1. Under **Reports**, choose **Create report**, then **Equality monitoring
   report**.
2. Give it a **Name**.
3. In **Question**, choose the question, such as **What is your age?**.
4. In **Round**, choose the round. Only rounds with an equality monitoring
   form are listed; a round's form is chosen on the round's page.
5. In **Break down by**, choose **Outcome** to compare who was awarded, or
   **Stage reached** to see how far each group got. Leave it at nothing for
   a total for each answer.
6. Save it, then choose **Run report**. It counts nothing until the round has
   closed, and shows no figures for a round with too few answers. A breakdown
   also waits until every applicant in the round has been told the decision.

**Download CSV** saves the figures shown. The file hides the same numbers as the
page, and the audit log records who took it. A report counts one round; it
cannot yet cover a programme or a year.
[Fair-funding monitoring reports](../../modules/insight/docs/monitoring-reports.md)
explains what is hidden and why.

## Dashboards

A dashboard puts several figures on one page. **Reporting** opens on the
dashboard shared with everyone, or on the list of dashboards where there is
none.

### Ready-made dashboards

Every tool that is switched on has a ready-made dashboard, listed under
**Ready-made, one for each tool**. Nobody has to set one up. Each opens on a
few headline figures, then charts of how things are going, and all of it is
worked out when the page opens.

Anyone who can run reports can open the ones for the tools their role opens.
They count records and never name a
person, and Case Management's keep back any number too small to show.

A ready-made dashboard cannot be changed. To make one your own, open it and
choose **Make your own copy**. You get a dashboard only you can see, and an
ordinary report for each of its tiles. Change any of them, set targets, and
share it when it is ready. A copy stays as you leave it when a later version
of Fairfold improves the original.

### Build your own

1. Under **Dashboards**, choose **Create dashboard**.
2. Name it and choose **Who sees it**:
   - **Only me**
   - **A team I am in**: the team as it stands, so people who join later see
     it too.
   - **Everyone who reads reports**
3. Under **Reports**, choose a report for each tile, and how it shows. Put the
   tiles in the order you want.
4. Choose **Create dashboard**.

| Shows as            | What it is for                                                                                                                                                           | Needs a report grouped by                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| **Headline figure** | One number, such as reports overdue. Over time, it is the latest month that has finished, how that moved from the month before, and a small chart of the months up to it | Nothing, or a month, quarter or year alone |
| **Chart**           | Comparing groups, largest first, or months in order                                                                                                                      | One column or more                         |
| **Heat map**        | Where two things meet, such as reason by month. The darker the square, the larger the number, and the number is in it                                                    | Two columns                                |
| **Table**           | Every figure                                                                                                                                                             | Anything                                   |

A report that also groups by **Currency** counts as if it did not, since that
only keeps money apart. The form offers only the ways that fit each report.

Each tile runs its report when the dashboard opens, so the figures are always
current. Choose a tile's title to open the whole report.

### Set a target

A headline figure can have a target. Choose **Set a target** beside it when
you change the dashboard, then say:

- whether the figure should reach the target or stay at it or less. More is
  better for money raised, and less is better for reports overdue.
- the target itself. Enter money in pounds.
- how close still counts as close, as a percentage of the target.

The tile then says **On target** (green), **Close to target** (amber) or
**Off target** (red), with the target beside it. The word and a shape say it
as well as the colour, so it reads the same in print and to someone who does
not see the colours. A figure in more than one currency is not rated.

Fairfold sets no targets of its own, because what is good enough is for you
to say. Ratings for each grant and programme are on the
[Scorecard](ratings-and-scorecards.md), which works by checks and not by
targets.

## Email a report on a schedule

On a report's page, choose **Email this report**.

1. Choose **Every week** or **Every month**.
2. Choose the **Day of the week**, or the **Day of the month**. A monthly
   email goes up to the 28th, which every month has.
3. Choose the **Time**. It is in your organisation's time zone.
4. Choose who gets it: **Me**, or **A team I am in**. A team gets it as the
   team stands each time it is sent.
5. Choose **Start emailing**.

The email names the report and links to it. It holds no figures: the person
signs in and sees the report with their own access. Fairfold checks each
recipient again every time it sends, so someone who has left, or who can no
longer run reports, stops getting it. Only the person who set the email up can
change or stop it, so nothing is sent while they are suspended, or once they have
left. A colleague can set up their own.

To pause it, tick **Pause it for now**. To end it, choose **Stop emailing**.

For the link to work, the operator sets `TPS_CONSOLE_ORIGIN` for the worker.
See [self-hosting](../self-hosting/README.md).

## What is recorded

Running a report, and creating, changing or removing a report, a dashboard or
a scheduled email, is recorded in the [audit log](audit-log.md). So is opening
or copying a ready-made dashboard.
