# ADR 0126: Red, amber and green ratings for live grants

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

A funder with a hundred live grants needs to know which few to look at today.
Fairfold had every fact that answers it, on six different screens, and no
answer. Most funders keep a red, amber and green column in a spreadsheet, typed
in by whoever remembers, with no reason beside it.

Constraints:

- What counts as late, or as a serious risk, differs between funders.
- A colour on its own means nothing to somebody who cannot see it, and little
  to anybody else.
- A figure on a chart has to match the list it opens.

## Options considered

1. **Staff choose the colour.** Simple, and out of date by the next morning.
2. **A score out of 100 from weighted checks.** One number hides which check
   failed, and nobody can say why a grant is 62.
3. **Worked out from the grant's records, as red as its reddest check, with a
   way to set it by hand for what the records cannot show.**

## Decision

Option 3 (migration 0544).

### The checks

| Check | What it looks at | Amber from | Red from |
| --- | --- | --- | --- |
| Reports | How late the most overdue progress report is | 1 day | 28 days |
| Payments | How late a payment is | 7 days | 30 days |
| Conditions | How long an unmet condition has held up a payment that is due | 1 day | 30 days |
| End date | How long ago the grant ended, if nobody has closed it | 30 days | 90 days |
| Spending | How far spending is from the budget's plan, over or under | 15% | 30% |
| Risks | The highest score of any open risk, out of 25 | 10 | 15 |

- Each organisation sets its own two numbers for each check, and can switch a
  check off. At least one stays on.
- A grant is as red as its reddest check. Checks are never added up or averaged.
- A check with nothing to look at is not checked, and never counts as green. A
  grant with no check to go on is **not rated**.
- A payment that a condition is holding is the condition's problem, not a late
  payment. It counts from the day the condition is settled. One already sent to
  Payments is that tool's to pay, and is not late here, unless Payments cancelled
  it.
- A payment that waits on something written beside it, with no condition recorded,
  is as late as its date says. Record the condition and it stops counting.
- The plan for spending runs evenly over the days the work does. A grant that starts
  in October has three months to spend that year's money, not twelve, and one that
  ends in June has six.
- Only a live grant is rated: released, its agreement accepted if it has one,
  and not closed.

### Worked out, never stored

- The rating is worked out when it is read. A new threshold applies at once, and
  a rating is never older than the records.
- The same rules take a day, so they say how a grant stood at the end of an
  earlier month. They use the thresholds of today, so that a line of months
  changes only when the grants do. They also use the records of today: a payment
  taken back from Payments, or a condition opened again, changes what an earlier
  month shows. The screen says both. Keeping a copy of each month was left out: it
  would freeze mistakes that somebody later put right.

### Set by hand

- Staff who can work on applications can set a grant's rating, with a reason and
  the last day it counts, up to a year away. After that day the worked-out rating
  is back without anybody doing anything.
- The page still shows what the checks found, and says who set the rating.
- Every rating set by hand is kept in the grant's history. The audit log records
  the change, and never holds the reason, which could be about a person.
- The reason is in the applicant's subject access export, and is taken away when
  they are erased. The rating stays, and no other can be set by hand on that grant,
  as nothing more is written about somebody who was erased (ADR 0027).

### How it looks

- A rating is a shape, a word and a colour: a square for red, a triangle for
  amber, a circle for green and a dashed ring for not rated.
- The reason is always beside it: "1 report is 45 days late".
- The three colours are chosen for light and for dark, are at least 3:1 against
  the page, and a test keeps them apart for the common kinds of colour blindness.

## Consequences

- One serious problem makes a grant red however well the rest is going. That is
  the point, and a funder that finds it too strict moves the threshold.
- Changing a threshold changes the past months on the chart too.
- Working ratings out means reading each grant's records each time. The demo's
  151 live grants take one pass over a handful of queries, whatever their number.
- The register can be filtered and sorted by rating, and its CSV has the rating
  and the reasons.
- A check added in a later version has its shipped thresholds in an organisation
  that saved its own before, until they are saved again.
- Rolling the migration back loses the thresholds, the ratings set by hand and when
  each report first came in.
