# Fair-funding monitoring reports

A fair-funding monitoring report shows whether your funding reaches people
fairly: who applied, and how far and how well each group did. It is built
from equality monitoring answers that applicants chose to give. Because
these answers are among the most sensitive data you hold, the report shows
totals only, and hides any number small enough to point at a person.

## What a report shows

- **Totals, never single responses.** A report counts one monitoring
  question's answers. Nobody who uses Reporting sees one person's
  answer, and reviewers and programme staff do not see whether anyone
  answered.
- **Only answers given with consent.** Applicants answer after they apply,
  they can skip it, and they can withdraw their answers. A withdrawn answer
  is not counted.
- **Only rounds that have closed for monitoring.** Figures do not move while
  applications and answers are still coming in.
- **One question, one round and at most one breakdown.** The two breakdowns
  are **outcome** and **stage reached**. Questions are never set against each
  other, and a report cannot yet cover a programme or a year of
  rounds.
- **Recruitment is counted by the year.** If you use
  [Recruitment](../../../docs/admin/recruitment.md), choose a year of
  recruitment in place of a round. One job has too few candidates to report on
  alone, so a year covers every job whose shortlisting finished in it, and is
  there once the year has ended. It has a total for each answer and no
  breakdown.
- **Counts, with a share beside them on a breakdown.** The share is of the
  people who gave that answer, so "18%" beside women in the accepted column
  means 18% of the women who answered were accepted. It appears only where
  both numbers behind it are shown. "Prefer not to say" is counted like any
  other answer.

A breakdown by **outcome** counts what each applicant was told: accepted, on
the waiting list or declined, in your own words for them, or withdrawn. A
breakdown by **stage reached** counts each application once, at the furthest
stage it got to, even if it was moved back.

A breakdown can be run only when every applicant in the round has been told
the decision or has withdrawn. Until then figures would move a few people at
a time, and each small move would point at somebody.

You need the **View equality monitoring totals, with small numbers hidden**
permission, which analysts have. Run a report from the equality monitoring
page. Every run is recorded in the [audit log](../../../docs/admin/audit-log.md)
with the report, its version and the rule applied. The record holds ids,
codes and the number of cells shown and hidden, and never a count of people
or an answer. No screen shows the figures of an earlier run. Run the report
again to see them again.

**Download CSV** gives the same table as a file. It is a run of its own, held
to the same rules, and the audit log shows who took it.

## How small numbers are hidden

Three protections apply to every report. Each is on for everyone, and no
setting turns one off.

### Hiding small cells

A cell that counts fewer people than the **threshold** is hidden. The screen
reads **Hidden** in its place. The threshold is 10 unless your funder has raised
it. A count of zero is shown. A cell is never shown as a bar, a range or a percentage
when it is hidden.

### Hiding more to protect the small cells

Hiding one cell is not enough if a total next to it gives the number away. So
the software also hides further cells and, where needed, totals, so that
hidden numbers cannot be found from what is shown. This is why a hidden cell
can hold more people than the threshold. Treat every hidden cell as hidden
and read nothing into it. On a breakdown by outcome, a cell holding all or
none of its group is hidden too, because it would tell someone who knows one
member's answer what that member's outcome was.

### Putting small columns together

A column with a few people in it would hide much of the table around it. So on
a breakdown by outcome, an outcome other than accepted with fewer than 20
people in it is counted with the next smallest, as **Other outcomes**. On a
breakdown by stage, a stage with fewer than 20 people in it is counted with the
next stage, and the column names both, such as "Sift to Panel".

### Protecting one report from another

The total, outcome and stage reports on one question and round are about the
same people, so they are worked out together. A number that would give a small
group away when set beside another of the three is hidden in all of them,
whichever you run first. Each run is also set against what was shown before,
and is refused if a figure has since moved by only a few people.

### Withholding a small group

If the whole group a table counts is smaller than the **minimum group**, the
report shows no table. It says: "Too few responses to show this report.
Choose a wider filter."

If you run a report that the software cannot show without risk of revealing a
small group, it refuses with: "This report can't be shown now, because it
could be set against earlier reports to reveal a small group. Choose a wider
filter." The refusal names no table or number, and it is recorded.

## A worked example

The numbers are invented. A funder runs a report on one question with no
breakdown, for a round that closed for monitoring. The threshold is 10.

| Answer            | Responses |
| ----------------- | --------- |
| Option A          | 46        |
| Option B          | 31        |
| Option C          | Hidden    |
| Option D          | Hidden    |
| Prefer not to say | 24        |
| Total             | 120       |

Two options are hidden. The report does not say which is the smaller. Report
the other rows as they are shown, and say that two options are not shown
because their groups are small.

Suppose the funder instead filters to a single small round with 14 responses
in all. The minimum group is 20, so the report shows only "Too few responses
to show this report. Choose a wider filter."

## When a report is withheld or refused

Choose a round with more answers, or remove the breakdown. A refusal means the
figures have moved by a few people since somebody last ran a report on the
question, for example because an applicant withdrew their answers.

Nothing you can change in a report will show a hidden number.

## The disclosure rule

The **disclosure rule** holds the threshold and the minimum group.

- The platform floor is a threshold of 10 and a minimum group of 20. A
  funder that has set nothing uses the floor.
- A funder can raise either number, never lower it. The minimum group cannot
  be smaller than the threshold. The limits are held in the code and by the
  database.
- Changing the rule needs the **Raise the thresholds that hide small numbers
  in reports** permission, which administrators have, and a fresh sign-in
  confirmation.
- Each change is a new version of the rule, recorded with the member who made
  it and what changed, and written to the audit log as
  "insight.disclosure_rule.changed".
- Every report shows the rule version it applied. While the funder uses the
  floor, there is no version.

## Using the figures well

- Do not try to work out a hidden cell from other reports, other filters,
  exports or your own knowledge of who applied. The protections assume
  nobody does, and the software records what has been shown.
- Do not publish figures for smaller groups than the report shows, or
  present a hidden cell as a number.
- Publish what the report shows, with the rule version.

## These figures stay in the console

Monitoring figures never enter the warehouse or the
[snapshot](loading-the-snapshot.md), and no dashboard shows them. Read them in
the console's report table, which is also the accessible form of the data.

The software provides the hiding and the audit record. You provide the legal
basis for asking the questions, the privacy notice and your decision to
publish. This guide is not legal advice.
