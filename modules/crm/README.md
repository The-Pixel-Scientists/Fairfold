# CRM

CRM is where staff find, tidy and organise the organisations and
people a funder works with. It builds on the shared record of organisations
and people that every tool uses, and never keeps its own copy of a name,
email address or identifier.

**Part of v1.0**, and on the demo.

## What it includes

- Search for organisations and people, and a page for each record with its
  timeline of applications, released decisions and interactions, and the
  history of its values.
- Possible duplicates, a side-by-side comparison, and merges that a named
  member of staff confirms.
- Lists and saved segments. Neither is consent to contact anyone.
- Imports from a CSV file that add records and, matched by their reference in
  the system they came from, update them.
- Editing a record, verifying an identifier, and relationships between
  organisations and people, with who may act for an organisation on the portal.
- Through the API only for now: recording a note, call, meeting or email.

The [guides](docs/index.md) say which jobs have a screen today.

## What comes later

- Sending changes back to another system.

## Switching it on

No tenant has the CRM until a tenant admin or the operator switches it on
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)), as
[Modules](../../docs/admin/modules.md) describes. While it is off, its
screens are hidden and its routes answer 404. Its data stays, and returns
when it is switched back on.

## Organisations and people

Organisations and people belong to the `party` module
([ADR 0017](../../docs/adr/0017-bespoke-crm-party-core.md)). This module
reads them, and asks for a change such as a merge or an import, only through
party's contracts. It never changes party tables itself, and its own tables
hold foreign keys only to the keys party publishes.

## What reaches the warehouse

[What reaches the warehouse](docs/warehouse-data-contract.md) says what this
module sends to the shared warehouse, and what never goes there.

## What belongs to this module

| What                     | Where                                            |
| ------------------------ | ------------------------------------------------ |
| Database schema          | `crm`                                            |
| Migrations               | `packages/db/migrations/NNNN_crm_<description>/` |
| Field classification     | `packages/db/classification/crm.ts`              |
| Generated database types | `packages/db/src/generated/crm.ts`               |
| Code                     | `modules/crm/src/`                               |
| Guides                   | `modules/crm/docs/`                              |

## Entry points

| Import                            | Holds                                                                                                                  |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `@pixel-scientists/crm/contracts` | Route and data contracts for records, search, duplicates, merges, lists, segments and imports, and the module's events |
| `@pixel-scientists/crm/server`    | Routes and services, and the module's part in a merge and in erasure                                                   |
| `@pixel-scientists/crm/console`   | Staff screens: search, record pages, duplicates, lists, segments and imports                                           |
| `@pixel-scientists/crm/portal`    | Empty                                                                                                                  |

Each entry point imports only what the
[grants module's rules](../grants/README.md#entry-points) allow, and
`pnpm check` enforces them.

## Guides

Start at the [CRM guides](docs/index.md).
