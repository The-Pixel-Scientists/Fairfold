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

- A rule may carry `endsOn`, its last day (migration 0383). Most have none.
- From the day after, `delegationFor` no longer counts it. Where every rule
  for an approval has ended, the answer is `rules` with none listed, so no
  one may approve it until a rule is renewed. Lapsed authority is not handed
  to the default of two approvers, which could be weaker than the rule that
  ended.
- Governance's overview lists the rules ending within 90 days, or ended, so
  the lapse is seen coming. Renewing is changing the date; the audit log
  keeps the old one.

## Amendment, 21 December 2026: approvals ask the rules

Until now nothing asked `delegationFor`, so a rule changed nothing (#329).
Aaron decided on 21 December 2026 that delegated authority should gate
approvals.

- When a tool asks for an approval of a governed action it passes the action
  and the amount: a payment run its total, a change of bank details nothing
  (any rule for it covers it), a variation the award as the variation leaves
  it. An amount in another currency is turned into the base currency at
  today's rate; with no rate the request is refused.
- With Governance on and rules for the action, the platform keeps on the
  request (migration 0385) the rules in force that cover the amount, as ids,
  role codes and team ids, and a count. **The narrowest rule a role or team
  holds (lowest ceiling, then fewest approvers) sets the count.** Anyone
  holding that rule, or another covering rule that needs no more people,
  may be one of the approvers. So someone senior can help approve a smaller
  amount, but someone whose own rule needs more people cannot approve with
  fewer. People from two such rules may approve together; this is looser
  than "meeting one rule" read strictly, and was chosen so that a request
  never waits on one person when a team could approve it.
- The database refuses a decision by anyone who holds none of the request's
  roles or teams, and takes the count from the authority, up to 9.
- Where only boards hold rules that cover the amount, the request keeps the
  boards and the step's own count; the screens say it is the board's to
  decide, and staff with the step's permission record it once it is decided.
- Where the organisation has rules for the action and none in force covers
  the amount, the request is refused with a 409 before anything is written.
- Where it has no rule for the action, or Governance is off, nothing
  changes: the step's own count applies, as set in Settings. That is not
  the default of two people this ADR first described, since every approval
  step already has an organisation-set count.
- A request keeps the authority it was made under. A rule changed or ended
  later does not change a request already waiting.
- An award decision is recorded and released in Grants, not through an
  approval request, so award rules are not checked yet. That is a follow-up
  (#334, below).

## Amendment, 21 December 2026: awards ask the rules

An award decision now goes through the `award` rules for its amount, in the
base currency (#334, migration 0387). Grants asks the platform, which asks
Governance, when an award is recorded and again when it is released:

- **Rules held by a role or team, one person enough, and the recorder holds
  one:** the recording is the approval. A programme manager may award up to
  their own limit without a second pair of hands, as the rule says.
- **Rules held by a role or team otherwise:** recording asks for approval
  through a `grants.award_decision` request that keeps the authority, as
  above, so only holders decide it, in the approvals inbox, and never the
  recorder. Changing the award's outcome or amount drops its approval (the
  database refuses to keep it) and asks again; a change by someone other
  than whoever asked waits until the request is decided or withdrawn.
- **Rules held only by boards:** the award names one of those boards'
  decisions, recorded in Governance, before release. Grants reads board
  decisions through Governance's server, never its tables.
- **Rules for awards, none in force covering the amount:** the award cannot
  be released. It can still be recorded, so a programme can see the gap.
- **No rule for awards, or Governance off:** nothing changes.

Release asks the rules again, so authority that lapsed after the award was
recorded stops it then. The release page holds back awards that are not
ready and says why; the API refuses a release that names one. The database
refuses to release an award whose approval request is not approved, whatever
the server does. Decisions imported as already released are left alone.

### Raising an award (1 January 2027)

A variation that raises an award past what whoever approves it may approve
alone under the `award` rules is refused. It needs somebody
whose authority covers the new amount, or a holder of
`grants.variations.exceed`, which only the Administrator role gives. That
permission approves no variation by itself: the administrator also needs a
role that does. An organisation with its own rules for changes to an award
is held to those instead. Going past a round's largest award or its budget
still warns and no more.
