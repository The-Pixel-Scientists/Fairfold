# ADR 0141: What a field said before it was changed

- **Status:** proposed
- **Date:** 2026-12-31
- **Deciders:** Aaron Gardner

## Context

The audit log keeps a field's old and new value only when the field is public
or internal ([ADR 0027](0027-erasure-across-modules-and-audit.md)), because an
event can't be changed when a person is erased. For personal and free text it
records that the field changed and no more. Somebody who overwrote a risk, a
case note or a volunteer's role by mistake could see who had done it and had
no way to find out what had been lost.

## Decision

`app.earlier_value` holds what such a field said before, one row for each
field, tied to the audit event that records the change.

- A handler passes `earlier: { 'governance.risk.title': before.title }` beside
  `changes` when it records the event. Empty values are not kept. Only fields
  that changed belong there.
- It shows on the record's own history, whose route already asks for the
  permission that reads the record. The audit log and its export never show
  it, since they reach people who can't open the record.
- It goes with the event when the audit log's time is up, with the person when
  they are erased, and with the record: a module whose records can be deleted
  gives the table the trigger `app.forget_earlier_values()`. Nothing more is
  kept about somebody once they are erased. A removal staff make may keep what
  the record said last beside its own event, as one of a decision does.
- Who voted which way in a decision is kept by id, a line for each, and the
  group's history puts the names in. With the person erased, the id names nobody.
- No role can change a row.

An applicant's own changes to their name, address and organisation stay in
`party.value_history`, which was made for them.

## Consequences

- The old words can be read and typed back in. There is no button that puts
  them back.
- A field that must never be kept twice, such as a health note or a monitoring
  answer, is left out by the handler. Special category data does not go here.
- What was overwritten before this release is still lost.
