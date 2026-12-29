# Reporting

Choose **Reporting** in the main navigation. It holds saved reports,
dashboards made of those reports, and emails that tell people when to look at
a report again.

## Who can do what

| Task                                                                                      | Permission           |
| ----------------------------------------------------------------------------------------- | -------------------- |
| Run reports, open dashboards shared with you, and email a report to yourself or your team | Run and view reports |
| Create and change reports and dashboards                                                  | Set up reports       |

The **Analyst** role has both. **Programme manager** can run and view
reports.
Change who has what under [Team and roles](team-and-roles.md).

Reports are shared across your organisation: anyone who can run reports can
open any saved report. Dashboards are not. Each one says who sees it.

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
6. In **Group by**, choose up to 3 columns to break the figures down. A
   column that holds a date or a time can also be grouped by month, quarter,
   year or financial year, such as **Committed on, by quarter**. A financial
   year starts in the month your organisation's year starts, April unless it
   is set otherwise, and reads as "April 2025 to March 2026".
7. Save it. The report page shows the figures as a table and a bar chart.
   Where a report both counts and adds up money, the chart draws the money
   and the table keeps both. Where every row is in one currency, the chart
   shows its figures in that currency and leaves the currency out of each
   bar's name.

Groups show in words, so a stored value such as `in_review` reads as
"In review", and a programme, round or organisation shows by its name rather
than its id. A board, a checklist, a mailing and an event show by name too. A
person is never named in a report.

A report that reads **Grants: score** leaves out the scores of any application you have
still to review, or declared a conflict of interest on, as the
[scoring pages](scoring.md#see-the-patterns-in-the-scores) do. It says so under
the figures, and a colleague who runs the same report may see different ones.

A report grouped by month, quarter, year or financial year alone shows its figures over time:
a column for each period, oldest on the left, with a row in the table for
every period from the first to the latest, including the ones where nothing
happened. Months and years are counted in your funder's time zone.
A report over time can also be grouped by **Currency**, as long as every
row it reads is in the same currency.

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
**Run and view reports** to people who may know them.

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

A dashboard puts several saved reports on one page, so the figures you check
every week are in one place.

1. Under **Dashboards**, choose **Create dashboard**.
2. Name it and choose **Who sees it**:
   - **Only me**
   - **A team I am in**: the team as it stands, so people who join later see
     it too.
   - **Everyone who reads reports**
3. Under **Reports**, choose a report for each tile, and whether it shows as a
   **Bar chart** or a **Table**. Put the tiles in the order you want.
4. Choose **Create dashboard**.

Each tile runs its report when the dashboard opens, so the figures are always
current. Choose **Open the report** on a tile to see the whole report.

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
longer run reports, stops getting it.

To pause it, tick **Pause it for now**. To end it, choose **Stop emailing**.

For the link to work, the operator sets `TPS_CONSOLE_ORIGIN` for the worker.
See [self-hosting](../self-hosting/README.md).

## What is recorded

Running a report, and creating, changing or removing a report, a dashboard or
a scheduled email, is recorded in the [audit log](audit-log.md).
