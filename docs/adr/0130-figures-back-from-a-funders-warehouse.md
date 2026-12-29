# ADR 0130: Figures that come back from a funder's own warehouse

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

[ADR 0061](0061-warehouse-feeds.md) sends a funder's records to its own
BigQuery dataset or PostgreSQL schema. Its analysts join them there to things
Fairfold does not hold, and work out a risk score, a deprivation decile or a
forecast. Until now the answer stayed there. The person deciding what to do
about a grant had to look in two places, or an analyst typed the figures into
the funder's own fields by hand.

Constraints:

- Fairfold holds the record. What staff typed, a decision, a payment and a
  status must never change because a model ran overnight.
- A figure has to say where it came from and how old it is, or a stale score
  reads as a fact.
- What the figures are, and what they are called, is up to each funder.
- A score about a person is a decision about them in the making, with duties
  that come with it (UK GDPR Articles 21 and 22). A score about an
  organisation is not.

## Options considered

1. **Analysts write through the API.** It works today, but someone has to
   build and run a job, and what it writes looks like what staff typed.
2. **The warehouse sends rows to an endpoint.** It needs code in the
   warehouse, and a key that can write to Fairfold kept outside it.
3. **Fairfold reads a table the funder names,** with the credential the feed
   already has.

## Decision

Option 3 (migration 0580).

- **A source** names a table or view beside a feed's own tables, the column
  that holds Fairfold's id, a column for the date if there is one, and up to 20
  columns to bring back. Its rows are about organisations or about applications
  and grants. The funder says what each figure is called, what kind of value it
  is and, for a list, which choices are red, amber or green.
- **Figures are kept apart,** in `app.warehouse_figure`, which only the
  worker's read writes. No other column is written, so nothing staff typed can
  be overwritten. They show in a panel of their own with the source's name and
  the day the figures are for.
- **They inform and do nothing else.** They show on the organisation,
  application and grant, filter the grants register, make CRM segments and can
  be reported on. The conditions of a round's flow, the ratings and the approval
  rules cannot use them. Applicants and reviewers do not see them.
- **After a read, Fairfold shows what the table says.** A record whose row has
  gone loses its figures. The exceptions are a table with no rows, or with none
  that match a record here: the read fails, says so and leaves the figures as
  they were, because a table is often empty while it is being rebuilt.
- **Never about a person.** A source cannot be about people, and a row about an
  application someone made for themselves is left out and counted.
- **What a read could not use is counted,** by reason: an id that is not here,
  an id on more than one row, a date or a value of the wrong kind.
- **Names only.** The set-up form takes names, not SQL. They are checked,
  quoted and never run as anything else. Work that needs a query goes in a view
  in the warehouse.
- Figures go out again in `brg_organisation_field` and `brg_application_field`,
  as the funder's own fields do, so the warehouse can say what Fairfold was
  showing on any day.

## Consequences

- An analyst changes a model in one place, and staff see the result without
  either of them touching the other's tool.
- A feed's credential must now be able to read as well as write. For BigQuery it
  already can. For PostgreSQL the funder grants it `SELECT` on the table.
- A figure is only as good as the model behind it. Fairfold shows its date and
  its source, and does not judge it.
- Someone who wants a figure to start work, such as a check on every
  high-risk organisation, makes a segment or a filtered list and works from it.
  Letting a figure change a record would be a new decision.
- Each funder can have 10 sources, each of up to 50,000 rows.
