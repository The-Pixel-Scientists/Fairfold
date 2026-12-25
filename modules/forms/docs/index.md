# Forms

Forms lets a funder collect answers outside a grant application: feedback from
the people it supports, event surveys, check-ins. Staff build a form, publish
it, and read the responses. People answer either after signing in to the
applicant portal or, for a form open to anyone, with no account at all.

It uses the same form engine as grant applications, so questions, branching,
required answers and "who sees this answer" work the same way.

## Who these guides are for

- **Staff** who build forms and read responses: start with
  [Build a form](building-forms.md).
- **Data protection leads and data people**: read
  [Anonymous forms and spam](anonymous-forms-and-spam.md),
  [Responses and totals](responses-and-totals.md) and
  [What reaches the warehouse](warehouse-data-contract.md).
- **People who run the platform**: read the [launch check](launch-check.md).

## What forms does

- Build a form with sections and questions, including questions that show only
  after an earlier answer. See [Build a form](building-forms.md).
- Preview the draft without storing anything.
- Publish a form as a fixed, numbered version. See
  [Publish a form](publishing.md).
- Take answers from people who sign in, from anyone, or from both. See
  [Anonymous forms and spam](anonymous-forms-and-spam.md).
- Show a form that anyone can answer inside a page of your own website. See
  [Show a form on your own website](embedding.md).
- Start from one of three feedback templates. See
  [Feedback templates](feedback-templates.md).
- Limit how many responses a form takes, keep a waiting list, let each person answer once, and tell
  people who come too late what to do. See [Publish a form](publishing.md).
- Send people a link or a QR code. See
  [Share a form](publishing.md#share-the-form).
- List, filter and read responses, mark spam, see counts and charts, and
  compare one group's answers with another's. See
  [Responses and totals](responses-and-totals.md).
- Follow responses up: who has each one, how far it has got and what was
  said. See [Follow up responses](responses-and-totals.md#follow-up-responses).

## Switch forms on

No tool is on by default. An administrator switches forms on as described in
[Modules](../../../docs/admin/modules.md). Once it is on, **Forms** appears in
the console for members who hold a forms permission.

While forms is off, its screens are hidden and its addresses answer "not
found". Switching it off keeps its data; the data returns when you switch it
back on.

## Who can do what

| Permission                              | What it allows                                                                      | Held by default   |
| --------------------------------------- | ----------------------------------------------------------------------------------- | ----------------- |
| Build forms and change their settings   | Create, copy, edit, preview, close, archive and change settings                     | Programme manager |
| Publish forms                           | Publish a draft as a new version                                                    | Programme manager |
| View form responses                     | List and read responses, see counts, add notes, be given a response, ask for emails | Programme manager |
| Mark form responses as spam             | Mark and unmark spam, follow responses up, give places                              | Programme manager |
| Change how long form responses are kept | Change retention (asks you to confirm it is you)                                    | Administrator     |
| Answer forms                            | Answer in the portal                                                                | Applicant         |

Another funder's forms and responses are never visible to you. Every table
forms uses is isolated by tenant in the database, not only in the screens.

## What is built today

This is the state of the code these guides were written against. Check it
against the release you run.

- Built: the forms contracts, the staff screens, the pages for people who
  answer, and the page shown on other websites.
- The API registers the forms routes: the staff routes for forms, drafts,
  versions, templates and responses, and the portal routes for people who
  sign in to answer. The anonymous routes (open a public form, get the
  browser check, send answers) and the lookup of a response by its reference
  are registered only when the operator sets both `TPS_FORMS_PROOF_KEY` and
  `TPS_FORMS_HASH_KEY`. Without them a form open to anyone cannot be
  answered, and the service still starts.
- Showing a form on another website needs an address of its own, which the
  operator sets. Without it, **Share** offers the link alone. See
  [Show a form on your own website](embedding.md).
- Forms sends the warehouse its forms, their sent responses and the answers
  to public and internal questions. See
  [What reaches the warehouse](warehouse-data-contract.md).
- A nightly job deletes responses past their end date. See
  [Responses and totals](responses-and-totals.md).

## Guides

1. [Build a form](building-forms.md)
2. [Publish a form](publishing.md)
3. [Anonymous forms and spam](anonymous-forms-and-spam.md)
4. [Show a form on your own website](embedding.md)
5. [Feedback templates](feedback-templates.md)
6. [Responses and totals](responses-and-totals.md)
7. [What reaches the warehouse](warehouse-data-contract.md)
8. [Launch check](launch-check.md)
