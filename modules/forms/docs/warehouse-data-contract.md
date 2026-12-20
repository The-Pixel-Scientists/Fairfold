# What reaches the warehouse

The warehouse is the shared store the tools feed so a funder can report across
them. This page says what forms sends it.

## What it sends

Forms has data contract version 1 (`packages/domain/src/warehouse/registry.ts`).
The snapshot carries three tables, each column classified internal, and
leaves all three out for a funder with forms switched off:

| Table            | Columns                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------ |
| `forms_form`     | id, title, who may answer, opens and closes, archived, created                             |
| `forms_response` | id, form, version, route, the person who answered when signed in, sent                     |
| `forms_answer`   | one row per answer that may leave: response, form, question id, question, its level, value |

Only sent responses go, and none marked as spam. An answer goes as text: a
number or yes or no as written, and choices, amounts, addresses and tables as
JSON.

## The rule

An answer may leave only if all of these are true:

- the version the response was answered on classifies the question **Public**
  or **Internal**;
- the question was shown to the person, given their other answers;
- the question is not a file question and is not **Only in totals**.

Everything else stays behind: **Personal** and **Special category** answers,
answers to hidden questions, anything that is not a question on the form. A
response's respondent reference and its hash, the idempotency key, the
browser check and the spam reason are not answers and never leave. The person
who answered while signed in is named by id in `forms_response` only, for
joining to the shared record's own tables.

Every classification has a decision in the code, so adding a new level without
deciding fails the build and the test beside it.

In the feedback templates, the rating and yes or no answers are **Internal**
and are sent. The comment answers are **Personal** and are not.

## How you can check this

- The rule: `modules/forms/src/server/warehouse.ts`, with its test beside it.
- The classification of each forms table and column:
  `packages/db/classification/forms.ts`. It covers `forms.form`,
  `forms.form_version`, `forms.response` and `forms.respondent_token`. A
  response's answers are classified question by question from the version it
  pinned, with special category as the highest level any answer can have.
- The contract: `dataContracts.forms` in
  `packages/domain/src/warehouse/registry.ts`, and what fills it in
  `apps/api/src/modules/forms-warehouse.ts`.

Only the snapshot feed carries forms today. A feed that updates as responses
arrive comes later.
