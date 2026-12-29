# ADR 0140: A ready-made dashboard for each tool, and targets on your own

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

Reporting could draw a saved report as bars or a table, and put several on a
dashboard. Until somebody built reports it was an empty page, and a tool
switched on today had nothing to show. A dashboard had no headline figures,
no heat maps and nothing to say whether a number was good. The report form had
no filters, so "reports overdue" could not be asked for at all.

## Options considered

1. **Seed ordinary reports when a tool is switched on.** They are the
   organisation's to change from the start, but a better version of one never
   reaches anybody who already has it, and removing one brings support calls.
2. **A page of charts written by hand in each tool.** The best looking, and 22
   pages to keep right, none of which can be changed by the organisation.
3. **Dashboards written in code as reports, run the same way as saved ones,
   with a copy to change.**

## Decision

Option 3.

- `modules/insight/src/contracts/ready-made-list.ts` holds one dashboard for
  each tool that has records in the warehouse. Each tile is an ordinary
  warehouse report, so it reads only what the data contract publishes and goes
  through the same checks, limits and run log as a saved one.
- Opening one is a `POST`, because it runs reports. It is recorded once as
  opening the dashboard, not once for each tile.
- A tile that reads a tool the organisation has switched off says so. The rest
  still show.
- A copy makes ordinary reports and one dashboard, private to whoever made it.
  The copy no longer follows the original.
- A new tool adds its dashboard to the list. A test fails when a tool has
  tables in the warehouse and no dashboard, or a tile names a column that does
  not exist.

### Tiles

What a report can be drawn as follows from its groups alone (`chartsFor`), so
the form, the server and the page agree:

| Tile | The report's groups, not counting currency |
| --- | --- |
| Headline figure | None, or one period of time |
| Chart | At least one |
| Heat map | Exactly two |
| Table | Any |

- A headline over time is the latest period that has finished. The one still
  running looks like a fall until its last day, so it is only shown, as "so
  far", where there is nothing else.
- A month in which nothing happened is drawn as nought. Leaving it out joined
  the months either side.
- Case Management keeps back a count small enough to point at somebody
  (ADR 0081). A total of what is left can move when nothing did, so its
  figures are never added across services, compared with the month before or
  drawn as a trend.

### Targets

- A target belongs to a tile, not to a report, so two teams can hold the same
  figure to different ones.
- It is a value, whether more or less is better, and how far off still counts
  as close. Met is green, close is amber and missed is red, always with a word
  and a shape.
- Ready-made dashboards have none. What is good enough is for each
  organisation to say.
- The rating is worked out on the page and is not stored, as in ADR 0126.
- A figure in two currencies is not rated.

### Days in filters

A filter can hold `day:12_months_ago` in place of a date. The server works the
day out when the report runs, on the organisation's calendar. A saved report
for "the last 12 months" stays true without anybody changing it.

## Consequences

- Opening a dashboard runs up to a dozen counts. Each is held to the same
  statement limit as a saved report.
- A tile's `chart` has two more values and three more columns (migration
  0590). Going back turns headline figures and heat maps into tables and drops
  the targets.
- One report still reads one table. A chart that sets grants against contact
  is a page of its own, such as CRM's relationships page.
