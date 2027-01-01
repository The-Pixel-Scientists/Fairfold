# Grants

Grants runs a funding round: programmes, rounds, forms, stages, assessment,
private decisions, release and export. Read what it does in the
[grants guides](../../../modules/grants/docs/README.md).

## Personal data it holds

From the records of processing, at v1.2.4: 102 `grants` tables, of which 5 can
hold special category data, 16 personal data and the rest internal. The special
category tables are:

| Table group | Data | Proposed condition |
| --- | --- | --- |
| Applications | Answers, and the answers as they stood before an application was sent back for changes, which can include health or other special category answers, classified field by field | Explicit consent |
| Adjustments | Reasonable adjustments an applicant asks for | Substantial public interest |
| Monitoring responses | Optional equality monitoring answers, stored apart from the application | Explicit consent |
| Progress reports | What a grantee reports, which can include special category answers | Explicit consent |

Confirm each condition in your own DPIA. Other data: applicant contacts,
reviewer assignments, scores, conflict declarations, decisions and their
emails, the feedback written for an applicant, messages and emailed replies,
fellows' reviews, the register of voters in a community vote, and application
files. New in v1.2, and also about a person:

- **Referees**: the names and email addresses an applicant gives, and what each
  referee wrote. A referee did not give you their own details, so say in your
  privacy notice where you got them. They are deleted when the applicant is
  erased, and staff can remove a referee before then
  ([ADR 0117](../../adr/0117-references-for-applicants.md)).
- **Signatures** on an agreement: the signer's name as it was that day, their role
  and when they signed ([guide](../../admin/signing-agreements.md)).
- **Feedback corrected after a decision**: what it said before, and who changed it.
- **Ratings set by hand**: the reason somebody wrote, which everyone who sees the
  rating can read. It is cleared when the grantee is erased
  ([guide](../../admin/ratings-and-scorecards.md)).

## Controls beyond the platform baseline

- Decisions are private until released. Recording an outcome and notifying
  the applicant are separate operations, and no code path rejects, awards or
  pays without a named user action:
  [Releasing decisions](../../admin/releasing-decisions.md).
- Answers are keyed by stable field ids, and an application pins the form
  version it was submitted against.
- Each answer is classified from its form version, so export, subject access
  and erasure treat special category answers differently:
  `packages/db/test/grants/answer-classification.test.ts`.
- Equality monitoring follows
  [ADR 0032](../../adr/0032-equality-and-monitoring-data.md): separate
  storage, no access for assessors, counts only. That ADR is still proposed.
  Check the code you run against it.
- Reviewers declare conflicts of interest.
- Scores can be adjusted for reviewers who mark high or low. It is off until a
  programme manager chooses it for a stage, the scores as given stay beside the
  adjusted ones, and a person still makes every decision:
  [ADR 0129](../../adr/0129-allowing-for-harsh-and-generous-reviewers.md).
- A red, amber or green rating is worked out from a grant's records and changes
  nothing by itself: [ADR 0126](../../adr/0126-red-amber-and-green-ratings.md).
- What a visitor types to check which grant fits stays in their browser:
  [ADR 0116](../../adr/0116-checking-which-grant-fits.md).
- The 360Giving export carries no applicant text.

## Row-level security and audit

- Each table has a policy and a cross-tenant denial test in
  `packages/db/test/grants/`.
- State changes, decisions and releases write audit events:
  `modules/grants/src/server/audit.ts`, tested in `audit.test.ts` beside it.
- Erasure and subject access reach grants data:
  `modules/grants/src/server/erasure.ts`.

## Open items

- A 360Giving file can hold a recipient identifier nobody has checked. The page
  lists each one before you publish ([Exports](../../admin/exports.md)).
- A published review of the equality data rules is not yet available.
