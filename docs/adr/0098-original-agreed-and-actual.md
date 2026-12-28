# ADR 0098: Original, agreed and actual on each grant

- **Status:** proposed
- **Date:** 2026-12-28
- **Deciders:** Aaron Gardner

## Context

A grant's page showed what stands now: the award, the payments, the budget and
the reports as they are after every change. What was first agreed was only in
the record's history, and a grant had no start or end date of its own. So
nobody could look at a grant and see that it has run three months over, or that
its last payment is larger than it was.

Three things have to be told apart: what was agreed at the start, what is
agreed now, and what happened.

## Options considered

1. **Work the original out from the history each time.** Nothing new to store,
   but the history keeps ids and states, not whole schedules, and is deleted
   when its retention period ends.
2. **A second column beside every date and amount.** Easy to read, but each
   table would need its own rule about when the first value stops changing.
3. **Keep the first terms once, as a record of their own, at the moment they
   become final.**

## Decision

Option 3 (migration 0490).

- **When the original is kept.** When the grantee accepts the agreement or, with
  no agreement, when the first payment is made, the first variation is applied
  or the award is closed. Until then nothing is final, and the original follows
  what is agreed now. Once kept, the database refuses to change it.
- **What is kept.** The start and end, the payments and the budget. The award
  first made is the decision's own amount, which never changes.
- **How an agreed date changes.** Directly, until the grantee accepts. After
  that, through a variation of its own kind, which somebody else approves. It
  leaves the award and the payments alone, and can wait at the same time as a
  variation of the money.
- **How a report's due date moves.** At once, with a reason, until the report is
  sent. Every move is kept with who made it, and the database refuses a new due
  date without one. The period the report covers stays as it was. If it is late
  again after a move, its reminders start again.
- **What happened** is the day the work started and ended, the payments made,
  the money spent and the day each report was sent. Staff record the first two.
  The others are known already.
- **Nothing is guessed.** For a grant that was under way before this, Fairfold
  shows what cannot have changed since it was agreed, and says "Not recorded"
  for the rest. Someone who knows the first dates can enter them, and correct
  them later, and they are marked as entered by hand.
- A fellowship already keeps its agreed dates, so they are read from there.

## Consequences

- The grant's page has the start, the end and the award at the top, each in the
  three columns. Payments, reports and the budget show the same in their own
  panels. The grants register and its download have the first award and the
  first end beside the current ones, and the grantee sees when the grant ends in
  the portal.
- An organisation that never uses agreements or variations still gets an
  original, from its first payment.
- With no agreement, an agreed date can still be changed by one person after the
  first payment, as a payment schedule can. The original stays, so the change
  shows.
- Moving a report does not tell the grantee. Staff send a message if they need
  to know.
- The first dates of older grants stay empty until somebody enters them. A
  history import does not bring them in yet.
