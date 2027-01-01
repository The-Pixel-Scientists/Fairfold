# Forms

Forms collects answers outside a grant application: feedback, event surveys,
registrations and check-ins. It uses the same form engine as grant
applications. See the [Forms guides](../../../modules/forms/docs/index.md). This
page describes v1.2.4.

## Personal data it holds

The records of processing list 6 `forms` tables, 1 that can hold special
category data, 2 with personal data and 3 internal.

| Table                    | What about a person                                                                                   | Kept                                   |
| ------------------------ | ----------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `forms.response`         | Their answers, which can include special category answers, classified question by question            | As long as the form's own setting says |
| `forms.response_note`    | What staff wrote while following a response up                                                        | With the response                      |
| `forms.respondent_token` | A one-way digest of the reference given to somebody who answered with no account, linked to no person | A day after it runs out                |

The proposed lawful basis is legitimate interests, with explicit consent for
special category answers. Confirm both in your own DPIA for each form you
publish.

## Controls beyond the platform baseline

- Forms is off until an administrator switches it on.
- Answers are keyed by stable field ids, and a response keeps the version of the
  form it was answered on.
- A form open to anyone is protected by rate limits and a check in the browser
  that sets no cookie ([ADR 0036](../../adr/0036-anonymous-public-submissions.md)).
- A form shows only on the websites an administrator lists.
- The nightly retention job deletes responses when their time passes:
  `packages/db/test/forms/retention.test.ts`.
- No email about a form holds an answer.

## Row-level security and audit

- Each table has a policy and a cross-tenant denial test in
  `packages/db/test/forms/`.
- Publishing and changing a form, and reading and changing responses, write
  audit events: `modules/forms/src/contracts/audit.ts` names them.
- Subject access and erasure reach the responses of people who signed in. An
  answer given with no account belongs to nobody the software can name.

## Open items

- A form on another website takes no files, and only a form that needs no sign-in
  can go there.
