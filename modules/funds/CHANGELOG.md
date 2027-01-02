# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- Ending a charge on a fund, or letting it go on, is refused once if a
  colleague has changed it since the page was opened.

## v1.2.3

### Fixed

- Raising an award no longer lowers what its fund has spent. Its funds pay first
  for what has been paid.
- A budget move is checked again when it is approved, and a warning that got worse
  has to be confirmed.
- A fund's history has each award and project put on it, changed or taken off.
- An award's funds can't be changed so that spending in a closed period moves.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: periods, budgets, charge rules and the funds on an
  award.
- The link to an award's grant or project shows only to somebody who can open it.

## v1.2.1

### Changed

- Whether gifts add to a fund's capital can change from a day, so statements for
  the days before it stay as they were.
- Money given back, and Gift Aid, go where the gift they belong to went: the
  capital, or what may be spent.
- Recording an entry, or taking a charge, says when a newer balance will be taken
  to have it already, for the fund it is paid to as well.

### Fixed

- What is due is worked out faster for a charge with a long backlog.

## v1.2.0

### Added

- What is left in each fund, worked out from a balance copied from the accounts,
  with what came in and what was paid since. The page compares each newer balance
  with what Fairfold had worked out (ADR 0102).
- What came in for each fund, by month, from Fundraising's gifts and Gift Aid,
  and a fund for gifts nobody chose one for.
- A warning, and a line in what needs doing, when a fund has promised more than
  is left in it.
- Funds held for donors (ADR 0133): charges for looking after a fund, worked out
  from the organisation's own rules and taken by a member; capital kept apart from
  what may be spent; investment income, gains and losses; what the donor said about
  an award; and a statement for the donor, to print or download.

## Up to v1.1.2

- First version: funds with the organisation's own types, periods, budgets,
  the funds each award and payment draws on, and moves between budgets with
  approval.
- Projects in Activities draw on funds as awards do.
- A landing page of what needs doing, a page for each fund with its figures
  by period and by month, its history and its tasks.
- Fund Accounting's tables in the warehouse, a donor's funds in subject
  access, and erasure and merges that reach them.
- A tool for AI agents to list funds and their figures, read only.
