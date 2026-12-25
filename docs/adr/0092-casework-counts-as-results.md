# ADR 0092: Casework counts as results in Impact

- **Status:** proposed
- **Date:** 2026-12-25
- **Deciders:** Aaron Gardner

## Context

A case closes against the outcomes of an Impact framework. ADR 0081 stopped
there: "It does not write to Impact, which holds measured results." So an
organisation that supports people directly reads a total off the figures page
and types it into Impact as its own measurement. Nothing says where the number
came from, and nothing stops the same people being counted in two results.

Impact's results go further than case figures do. Everyone who can read a
framework sees them, and so do the warehouse, reports and a spreadsheet anyone
exports. Few of those people may see case figures.

## Options considered

1. **Leave the copying to people.** The number goes in whatever its size.
2. **Send every service's numbers to Impact each month.** Nobody has to
   remember. Impact would then hold numbers nobody chose to publish.
3. **Let a person record a service's number as a result.** This is what a
   form's answers do already.

## Decision

Option 3 (migration 0473).

- The figures page offers it for one service at a time, to a member who may see
  case figures and record results. Neither permission is enough alone.
- The member chooses whole months that have finished, what to count and the
  indicator. What can be counted is referrals, cases started, cases closed, and
  the closed cases that reached each outcome, in full or at least in part.
- Case Management counts, again, at the moment of recording. Impact never reads
  a case.
- **A number from 1 to 4 is never handed over.** That is the warehouse's rule in
  ADR 0081, applied where the count is made. Impact refuses one when a result is
  corrected too, and so does the database.
- The result names the service and has a source of its own. It names no case.
- Two results from one service for one indicator cannot cover the same day.

This amends one sentence of ADR 0081: a case still writes nothing to Impact,
and a person may now record a count of them there.

## Consequences

- A service that closes a few cases a month has to record a longer period.
- Two results can still be compared. If 12 people reached an outcome and 13
  reached it at least in part, one person did in part. Telling who takes more
  than Impact holds, and whoever records a result is told that a small number
  can point to a person.
- A result does not follow a case that is reopened, corrected or erased. It
  stays as recorded until someone removes it.
- These are counts of cases. A person with two cases counts twice.
