# Due diligence

Due Diligence covers checks on applicants and grantees: registry lookups,
sanctions screening, risk ratings, checklists and monitoring visits. See the
[Due Diligence guides](../../../modules/assure/docs/README.md). This page
describes v1.2.4.

## Personal data it holds

The records of processing list 21 `assure` tables, 9 with personal data, 11
internal and 1 public (entries from the charity registers). By purpose:

| Purpose | Data | Who it is about | Proposed basis |
| --- | --- | --- | --- |
| Due diligence | Checklists and responses, snapshots of registry lookups and the officers they name, risk ratings and income | Applicants, contacts, organisation officers | Legitimate interests |
| Sanctions screening | Screening runs, matches, the decisions on them, and reference lists | Applicants, contacts, officers, listed persons | Legal obligation |
| Grant monitoring | Monitoring visits, who goes, attendees and evidence | Applicants, contacts, staff | Legitimate interests |

Officers' names are deleted 12 months after the lookup that found them. Lookups,
screening, decisions, ratings and incomes are deleted after six years. The
nightly retention job does both, and neither period can be changed. A possible
match keeps its own copy of the name it was raised from for its six years, and
stays until the last decision on it has gone. Nothing about a person on a legal
hold goes until the hold is lifted. Entries from a sanctions list that was
replaced more than 90 days ago go the next time a new list loads. Checklists and
visits have no period of their own. Registry and sanctions data come from third
parties. The rules for using them are in
[ADR 0031](../../adr/0031-registry-lookups-and-sanctions-data.md), still
proposed.

## Controls beyond the platform baseline

- Due Diligence is off until an administrator switches it on.
- A screening match is a lead, and a named user records a decision on each
  one, so the software never rejects an applicant by itself.
- Outbound lookups go through the checked outbound dispatcher.
- Classification, erasure and retention have database tests:
  `packages/db/test/assure/`.

## Row-level security and audit

- Each table has a policy, with cross-tenant denial tests in
  `packages/db/test/assure/`.
- Lookups, screening runs, opening a match, each decision, checklists and visits
  write audit events: `modules/assure/src/contracts/audit.ts` names them.
- Subject access and erasure reach its records:
  `modules/assure/src/server/subject-data.ts`,
  `modules/assure/src/server/erasure.ts`.

## Open items

- Screening reads the UK sanctions list only where the operator has set its
  address, and a register lookup works only where its key or address is set.
- Politically exposed person and adverse-media checks are not built.
