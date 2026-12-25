# Data protection

Data Protection holds rights requests, breaches, impact assessments, legal
holds and records of processing. See the
[module README](../../../modules/privacy/README.md).

## Personal data it holds

| Table | What about a person | Kept |
| --- | --- | --- |
| `privacy.rights_request` | Who asked, what they asked in their own words, and dates | Six years after it closed, or the funder's own period |
| `privacy.request_message` | What the person and staff wrote about it | With the request |
| `privacy.request_file` | Which files were handed to the person on the portal, and when they first downloaded each. The files hold their data | 90 days, and longer only while the person is on hold |
| `privacy.legal_hold` | That their records are held, and why | Six years after it was lifted, or the funder's own period |
| `privacy.breach` | A description, treated as special category text | Six years after its last change, or the funder's own period |
| `privacy.deadline_reminder` | Which member of staff was emailed about a breach's 72 hours or a review, and when. Nothing about the person or the breach itself | Six years, or the period the funder chose for breaches, and never longer than its breach or hold |

Every column's sensitivity and retention rule is in
`packages/db/classification/privacy.ts`. An erasure clears what the person
wrote and keeps the kind of request, its dates and how it ended.

## Row-level security and audit

Every table has a tenant policy and a cross-tenant denial test. Placing,
changing and lifting a hold, sending a request or a message, handing over,
taking back or first downloading a file, and every change to a request or a
breach write an audit event with ids and codes only.

## Related parts of the platform

- A records of processing generator reads the classification map:
  `packages/db/src/records-of-processing.ts`. The
  [DPIA template](../dpia-template.md) quotes it.
- Subject access and erasure run across modules from the map:
  [Retention and subject access](../../admin/retention-and-subject-access.md).
- What an erasure keeps and why:
  [ADR 0070](../../adr/0070-records-the-law-keeps-and-legal-holds.md).
- The [incident runbook](../../runbooks/incident.md) has the 72-hour route to
  the Information Commissioner's Office.

## Open items

- Six years is a judgement, not a rule found in law. The funder's adviser
  confirms it.
