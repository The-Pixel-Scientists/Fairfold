# Data Protection

Data Protection helps the person at a funder who answers data
protection requests, records breaches, writes impact assessments and keeps
records of processing. It works from how every tool classifies its data. It
keeps a record of each job and gives no legal advice.

**Part of v1.0**, and on the demo.

## What it includes

- An overview of what is open and due: requests by days left, breaches by
  the step they wait for, impact assessments due for review, and consent
  over time.
- Rights requests with their deadlines: one month, extensions, and stopping
  the clock while you wait for the person. Reminder emails before the date
  and after it.
- People asking from the applicant portal, checked by their own sign-in, with
  messages both ways and the files staff hand over for them to download.
- Exporting or erasing a person's data across every tool, each started by a
  named person. What the law keeps shows before anyone erases.
- Legal holds, which stop an erasure while a claim or an investigation needs
  a person's records.
- A set time after which closed requests and breaches are deleted.
- A breach log with the 72-hour clock, and a record of who was told. Staff can
  change a breach's details as they learn more. Colleagues are emailed when one
  is recorded and before its 72 hours run out.
- Data protection impact assessments: screening, assessment, sign-off and a
  template.
- Reminder emails when an impact assessment or a legal hold is due for review.
- Records of processing, generated from the classification map and shown
  tool by tool, with your own activities and processors added.
- A person's consent history, read from the shared record.

## What comes later

- Choosing how many days ahead each reminder email goes. Today they are fixed.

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
module sends its rights requests, breaches, assessments, activities and processors
as codes, counts and dates, and never whose request it was. [Data contracts](../insight/docs/data-contracts.md#contracts-in-this-release)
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
| `@pixel-scientists/privacy/contracts` | Route and data contracts for requests and their tasks and messages, legal holds, deadlines, breaches, impact assessments, records of processing and consent history |
| `@pixel-scientists/privacy/server`    | Routes and services, the module's audit rules, its part in erasure and whether a legal hold stops one                                                                    |
| `@pixel-scientists/privacy/console`   | Staff screens: requests, legal holds, breaches, impact assessments, records of processing and consent history                                          |
| `@pixel-scientists/privacy/portal`    | Nothing yet: the portal's own pages about a person's data are in `apps/portal/src/your-data`                                                                                                                |

Each entry point imports only what the
[grants module's rules](../grants/README.md#entry-points) allow, and
`pnpm check` enforces them.

## Guides

Start at the [Data Protection guides](docs/README.md).
