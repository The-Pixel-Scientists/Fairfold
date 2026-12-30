# Figures from your own warehouse

If your analysts work things out in your own data warehouse, Fairfold can show
the answers on the records they are about: a risk band on an organisation, the
deprivation decile of the area it works in, or how likely a grant's next report
is to be late.

A figure from the warehouse is there to be read. It never changes anything your
team recorded, and it never moves, decides or pays anything.

## Where figures show

- **On the record.** An organisation, an application and a grant each have a
  panel called **Figures from your warehouse**. It shows each figure, what it
  means, which source it came from and the day it is for. A grant shows the
  figures about its organisation too.
- **In Grants.** **Figures from your warehouse**, above the list, shows only the
  grants with one value, such as "Risk band: High". **Download CSV** has a
  column for each figure.
- **In CRM segments.** Filter organisations by a figure that is a list or a yes
  or no, as you would by one of your own fields.
- **In Reporting.** They are in the tables of your own fields for organisations
  and applications.

Applicants never see them, and neither do reviewers. A figure cannot be used in a
round's flow, a rating or an approval rule.

## Set one up

You need the **Set up feeds to your own warehouse** permission, which an
administrator has, and a [feed](../self-hosting/warehouse-snapshot.md#keep-a-warehouse-up-to-date)
to the warehouse. Ask your analysts for a table laid out
[as the guide for them describes](../self-hosting/warehouse-snapshot.md#figures-that-come-back).

1. On the **Data** page, under **Figures from your warehouse**, choose **Bring
   figures back**.
2. Give the source a **Name**. It shows beside every figure as where it came
   from, so "Risk model" is better than "Table 2".
3. Say what each row is about: **Organisations**, or **Applications and
   grants**. This cannot be changed later.
4. Give the names of the table, the id column and, if there is one, the column
   with the date the figures are for. Without one, Fairfold shows the day it read
   them.
5. For each figure, give the column, the name to show, the kind of value and what
   it means. Write that last one for a colleague who has never met your
   analysts.
6. For a list such as High, Medium and Low, add each choice as the table writes
   it. Give it a colour if one helps. The words always show with it.
7. Choose **Save and read now**. Fairfold may ask you to confirm it is you.

You can have up to 10 sources, with up to 20 figures in each.

## Check a read

Each source shows its last read: how many records have figures, how many are
different from before, and anything it could not use. **Read history** has the
earlier ones.

| What it says | What to do |
| --- | --- |
| No organisation here has that id | Usually a record that has since been merged or removed. If there are many, check the id column. |
| About a person who applied for themselves | Nothing. Figures are never kept about people. |
| The same id was on more than one row | Give the table one row for each record. None of those rows is used, because Fairfold cannot tell which is right. |
| A value was not of the right kind | Change the kind of value, or add the choice that is missing. |
| The table had no rows | Often it was being rebuilt. The figures already here stay, and Fairfold tries again in an hour. |

## Change or remove one

**Change** has everything but the feed and what the rows are about. **Archive**
takes the source's figures off every record at once. The table in your warehouse
is not touched. Archiving a feed archives its sources too.

A segment that uses a figure you remove finds nobody, so change the segment
as well.

Every change, and every read that changed a figure, is in the
[audit log](audit-log.md).
