# Data Protection

Data Protection helps the person at a funder who answers data
protection requests, records breaches, writes impact assessments and keeps
records of processing. It works from how every tool classifies its data. It
keeps a record of each job and gives no legal advice.

## What the first release includes

- An overview of what is open and due: requests by days left, breaches by
  the step they wait for, impact assessments due for review, and consent
  over time.
- Rights requests with their deadlines: one month, extensions, and stopping
  the clock while you wait for the person.
- Exporting or erasing a person's data across every tool, each started by a
  named person.
- A breach log with the 72-hour clock, and a record of who was told.
- Data protection impact assessments: screening, assessment, sign-off and a
  template.
- Records of processing, generated from the classification map and shown
  tool by tool, with your own activities and processors added.
- A person's consent history, read from the shared record.

## What comes later

- People sending a request through the applicant portal. Until then you log
  each request by hand.
- Statutory retention periods for privacy records.
- Reminders about request, breach and review deadlines. Until then the
  overview shows what is due first.
- Bank holidays and other days off in the request clock. Until a funder can
  record them, only a weekend moves a due date.

## Switching it on

No tenant has this tool until a tenant admin or the operator switches it on
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)), as
[Modules](../../docs/admin/modules.md) describes. While it is off, its
screens are hidden and its routes answer 404. Its data stays, and returns
when it is switched back on.

## Organisations and people

People and their consent belong to the `party` module
([ADR 0017](../../docs/adr/0017-bespoke-crm-party-core.md)). This module
reads them only through party's contracts and never changes party tables.
Its own tables hold foreign keys only to the keys party publishes.

## What reaches the warehouse

Each tool's data contract sets what it sends to the shared warehouse. This
module has none, so it sends nothing. [Data contracts](../insight/docs/data-contracts.md#contracts-in-this-release)
lists every contract in this release.

## What belongs to this module

| What                     | Where                                                |
| ------------------------ | ---------------------------------------------------- |
| Database schema          | `privacy`                                            |
| Migrations               | `packages/db/migrations/NNNN_privacy_<description>/` |
| Field classification     | `packages/db/classification/privacy.ts`              |
| Generated database types | `packages/db/src/generated/privacy.ts`               |
| Code                     | `modules/privacy/src/`                               |
| Guides                   | `modules/privacy/docs/`                              |

## Entry points

| Import                                | Holds                                                                                                                                     |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `@pixel-scientists/privacy/contracts` | Route and data contracts for requests and their tasks, deadlines, breaches, impact assessments, records of processing and consent history |
| `@pixel-scientists/privacy/server`    | Routes and services, the module's audit rules, and its part in erasure                                                                    |
| `@pixel-scientists/privacy/console`   | Staff screens: requests, breaches, impact assessments, records of processing and consent history                                          |
| `@pixel-scientists/privacy/portal`    | Empty in the first release                                                                                                                |

Each entry point imports only what the
[grants module's rules](../grants/README.md#entry-points) allow, and
`pnpm check` enforces them.

## Guides

Start at the [Data Protection guides](docs/README.md).
