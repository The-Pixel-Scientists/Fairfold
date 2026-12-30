# CRM

CRM is where staff find, tidy and organise the organisations and people they
work with. See the [CRM guides](../../../modules/crm/docs/index.md). This page
describes v1.2.0.

## Personal data it holds

The records of processing list 19 `crm` tables, 6 with personal data and 13
internal: interactions, emails logged against a record and their files, imports,
references to other systems, relationships, lists, segments, tasks and merge
records. Names and contact details stay in the [shared record](party.md). The
proposed lawful basis is legitimate interests. No special category data is
classified here, so do not type any into a note.

| Data                                          | Kept for                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------ |
| Rows of an import                             | 30 days, or longer if you choose                                         |
| Import jobs                                   | 90 days, or longer if you choose                                         |
| The raw copy of an email sent to the mail log | A day at most                                                            |
| Everything else                               | While your organisation has an account, unless an erasure ends it sooner |

## Controls beyond the platform baseline

- CRM is off until an administrator switches it on.
- A merge and an import each ask the person to confirm it is them. Every merge
  keeps what it changed, so it can be undone, except where a tool joined two
  records into one: the review before the merge says so.
- An email can be dropped on a record, and is kept there with its attachments,
  which are checked for viruses first. It is filed with everyone in your records
  who is in it, so a subject access request finds it, and erasing one of them
  clears it for all of them ([guide](../../admin/keep-an-email.md)).
- Being on a list or in a segment is not consent to be contacted.
- Import rows and jobs are deleted by the nightly retention job:
  `packages/db/test/crm/retention.test.ts`.

## Row-level security and audit

- Each table has a policy and a cross-tenant denial test in
  `packages/db/test/crm/`.
- Changes, merges, imports and reads of a person's record write audit events:
  `modules/crm/src/contracts/audit.ts` names them.
- Subject access, erasure and merges reach CRM's records:
  `modules/crm/src/server/subject-data.ts`, `modules/crm/src/server/erasure.ts`.

## Open items

- Recording a note, call or meeting by hand is through the API only.
