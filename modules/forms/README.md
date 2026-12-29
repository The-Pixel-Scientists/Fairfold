# Forms

Forms collects answers outside a grant application: feedback from
the people a funder supports, event surveys and check-ins. Staff build a
form, publish it and read the responses. People answer after signing in to
the applicant portal or, on a form open to anyone, with no account at all.

It uses the same form engine as grant applications, so questions, branching,
required answers and who sees each answer work the same way.

**Part of v1.0**, and on the demo.

## What it includes

- Forms with sections and questions, including questions that show only
  after an earlier answer, and a preview that stores nothing.
- Publishing a form as a fixed, numbered version. Every response keeps the
  version it was answered on.
- Forms for people who sign in, for anyone, or for both. A form open to
  anyone is protected by rate limits and a short check in the browser that
  needs no puzzle and sets no cookie
  ([ADR 0036](../../docs/adr/0036-anonymous-public-submissions.md)).
- Three feedback templates to start from.
- Places, for a form that takes only so many responses, a waiting list once they
  are taken, one response from each person who signs in, and the funder's own words for people who come too late.
- Responses that staff list, filter and read, with counts, charts, spam
  marking and one group's answers beside another's.
- Following responses up: who has each, how far it has got, and notes. Home
  counts the ones waiting.
- Emails: a receipt to people who sign in, word that they have a place, and, for each member who asks, one
  soon after responses arrive or each morning. None holds an answer.
- Copying, closing, archiving and bringing back a form.
- How long each form's responses are kept, set per form.
- A Share page with the form's link, a QR code to print, and code that shows the form on the
  funder's own website, on the websites an administrator lists and no others
  ([ADR 0035](../../docs/adr/0035-embeds-and-custom-domains.md)).

## Switching it on

No tenant has this tool until a tenant admin or the operator switches it on
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)), as
[Modules](../../docs/admin/modules.md) describes. While it is off, its
screens are hidden and its routes answer 404, for staff and for people
answering. Its data stays, and returns when it is switched back on.

## Organisations and people

People who answer belong to the `party` module
([ADR 0017](../../docs/adr/0017-bespoke-crm-party-core.md)). This module
reads them only through party's contracts and never changes party tables.
Its own tables hold foreign keys only to the keys party publishes.

## What reaches the warehouse

[What reaches the warehouse](docs/warehouse-data-contract.md) says what this
module sends to the shared warehouse, and the rule that decides which
answers may ever go there.

## What belongs to this module

| What                     | Where                                              |
| ------------------------ | -------------------------------------------------- |
| Database schema          | `forms`                                            |
| Migrations               | `packages/db/migrations/NNNN_forms_<description>/` |
| Field classification     | `packages/db/classification/forms.ts`              |
| Generated database types | `packages/db/src/generated/forms.ts`               |
| Code                     | `modules/forms/src/`                               |
| Guides                   | `modules/forms/docs/`                              |

## Entry points

| Import                              | Holds                                                                                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `@pixel-scientists/forms/contracts` | Route and data contracts for forms, versions, templates, responses and anonymous answers, and the module's events |
| `@pixel-scientists/forms/server`    | Staff, portal and anonymous routes, and the rule for what may reach the warehouse                                 |
| `@pixel-scientists/forms/console`   | Staff screens: forms, the builder, templates, settings and responses                                              |
| `@pixel-scientists/forms/portal`    | Pages for answering a form, signed in or not, and for reading your own responses                                  |

Each entry point imports only what the
[grants module's rules](../grants/README.md#entry-points) allow, and
`pnpm check` enforces them.

## Guides

Start at the [Forms guides](docs/index.md).
