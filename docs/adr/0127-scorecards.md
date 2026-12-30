# ADR 0127: A scorecard for each programme

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

Ratings (ADR 0126) say how one grant is doing. A head of programmes asks how
each programme is doing, which one to worry about, and whether it is getting
better. The dashboards that exist show money and numbers of applications.

## Options considered

1. **Dials and a page of small charts.** Familiar, and most of the page is ink
   that carries one number.
2. **A chart builder.** Every funder would design its own, and most would never
   start. Insight already takes the warehouse to a reporting tool for this.
3. **One page with a fixed order: how many, which programme, what is wrong,
   which grants, and is it getting better.**

## Decision

Option 3, at **Scorecard**, with the same page for a single programme.

### What it measures

| Measure | Amber | Red |
| --- | --- | --- |
| Live grants rated green, of those rated | Below 80% | Below 60% |
| Progress reports in on time, last 12 months | Below 85% | Below 70% |
| Payments made on time, last 12 months | Below 90% | Below 75% |
| Spending against plan, over or under | From 10% | From 25% |

- The thresholds are the organisation's own, on the same page as the checks.
- A programme is as red as its reddest measure, however few grants it has. The
  count is always beside the percentage, "1 of 2 reports", so that nobody takes
  50% of two for 50% of two hundred.
- "On time" means sent or paid before the day the matching check turns amber, so
  one setting answers both questions. A report sent back and sent again came in
  when it first did.
- A share is rounded, except that 99.6% never reads as 100%.
- Each measure has the figure before it: three months ago for grants on track,
  and the year before for reports and payments.

### How it is shown

- Every figure opens the grants behind it, and the list has the same number of
  grants as the figure. The server works both out with the same function.
- What the checks find is a heat map of programmes against checks, in one colour
  that gets stronger. Each cell has its count in words, and an empty one says
  "Nothing to check". It uses the same table as score heat maps.
- Red and amber are used only for ratings, never to decorate a chart.
- The months are stacked columns of red and amber from zero, with the numbers in
  a table underneath.
- Programmes come reddest first, and can be sorted by name or size.
- On paper every column of the table fits an A4 page upright.

## Consequences

- There is nothing to set up. A funder with live grants has a scorecard.
- A programme with one late grant can be red. The count shows why.
- A funder cannot add a measure of its own yet. Outcomes against targets is the
  first to add.
