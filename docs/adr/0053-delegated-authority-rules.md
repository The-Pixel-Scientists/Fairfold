# ADR 0053: Delegated authority is a set of rules the organisation writes

- **Status:** proposed
- **Date:** 2026-12-06
- **Deciders:** Aaron Gardner

## Context

Fairfold Governance has to answer one question for the other tools: who may
approve this, and how many of them does it take? Payments asks it before a
payment is released or bank details change
([ADR 0043](0043-payee-bank-details-and-payment-controls.md)). Grants asks it
before an award or a variation.

Organisations do not agree on the answer. One funder lets a programme manager
approve awards up to a limit and sends the rest to a panel. Another sends
everything to its trustees. A third has no panels at all. Their words differ
too: board, committee, panel, circle, council.

Fairfold is a tool for any of them, so the answer cannot be written into the
code, and neither can the words.

## Options considered

1. **Fixed thresholds per role in code,** changed by a release. Simple, and
   wrong for every organisation but the first.
2. **A scheme of delegation document** uploaded as a file. It is what many
   organisations have today, but nothing can check an approval against a
   file.
3. **Rules as rows,** written by the organisation, that the other tools ask
   through one function.

## Decision

Option 3.

- A rule says what is approved (the organisation's own wording), optionally
  which action in Fairfold it governs (an award, a payment, a change of
  payment details, a variation), a ceiling in money or none, how many
  approvers it takes, and who holds the authority.
- **The holder is a role, a team or a board. It is never a named person.**
  People change jobs. A rule that names a person is wrong the day they move,
  and it would put a person's name in a table with no way to erase it.
- **With no rule for an action, an approval takes two people.** This is the
  default the organisation can change by writing a rule, including a rule
  that says one approver is enough. It is not a floor.
- Every rule whose ceiling covers the amount applies, and meeting any one of
  them is enough. A rule with no ceiling covers any amount. Where the
  organisation has rules for an action and none covers the amount, nobody
  may approve it in Fairfold until a rule says who can.
- A rule held by a board is not met by people pressing approve. It means the
  matter goes to that board, and the board's decision is the record.
- The kind of a board and the outcome of a decision are free text with
  suggestions, not lists in code.
- Other tools ask through `delegationFor` in the module's server entry
  point. They do not read the table.

## Consequences

- An organisation can set a rule that weakens the default. That is its
  decision to make, every change is in the audit log, and only a role with
  `governance.delegations.manage` can make it.
- ADR 0043's rule that a change to bank details needs two people is the
  default here, not a constant. This was settled on 6 December 2026 with the
  Payments work: two approvers is the default and not a floor, so an
  organisation may write a rule that allows one. Payments enforces no floor
  of its own.
- Rules are not versioned in this slice. The audit log says who changed what
  and when; reading the rules as they stood on a past date is not built.
- Free-text kinds and outcomes cannot be counted reliably in a report until
  the warehouse contract says how to group them.

## Amendment, 20 December 2026: rules that end

Aaron decided on 20 December 2026 that delegated authority should be able
to lapse, since a scheme of delegation is usually reviewed each year.

- A rule may carry `endsOn`, its last day (migration 0382). Most have none.
- From the day after, `delegationFor` no longer counts it. Where every rule
  for an approval has ended, the answer is `rules` with none listed, so no
  one may approve it until a rule is renewed. Lapsed authority is not handed
  to the default of two approvers, which could be weaker than the rule that
  ended.
- Governance's overview lists the rules ending within 90 days, or ended, so
  the lapse is seen coming. Renewing is changing the date; the audit log
  keeps the old one.
