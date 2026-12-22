# Due Diligence

Due Diligence helps a funder check an applicant before funding them.
It looks up public registers, screens names against the UK sanctions list,
points out records that look alike, and keeps checklists and monitoring visit
records. It advises: a named person decides every outcome, and nothing here
rejects, holds or pays an applicant.

## What the first release includes

- Registry lookups from the Charity Commission and Companies House, kept as
  dated copies and refreshed on request
  ([ADR 0031](../../docs/adr/0031-registry-lookups-and-sanctions-data.md)).
- Sanctions screening against the UK sanctions list when an application is
  submitted. A named person reviews and decides every possible match.
- Possible duplicate applications, shown as advisory flags.
- Due diligence checklists, versioned, answered for each application.
- Monitoring visit records, with who is going, a checklist, follow-up and
  evidence. With [Field App](../field) on, a planned visit goes on a phone and
  works with no signal.

## What comes later

- Lookups from OSCR and CCNI.
- Checking reused bank details between applications.
- Politically exposed person and adverse-media checks.

## Switching it on

No tenant has this tool until a tenant admin or the operator switches it on
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)), as
[Modules](../../docs/admin/modules.md) describes. While it is off, its
screens are hidden and its routes answer 404. Its data stays, and returns
when it is switched back on.

## Organisations and people

Organisations and people belong to the `party` module
([ADR 0017](../../docs/adr/0017-bespoke-crm-party-core.md)). This module
reads them only through party's contracts and never changes party tables.
Its own tables hold foreign keys only to the keys party publishes.

## What reaches the warehouse

Each tool's data contract sets what it sends to the shared warehouse. This
module sends its register checks, screenings and how their matches were decided,
checklists, visits, ratings and entered income as codes, dates and amounts,
with no person's name or id. [Data contracts](../insight/docs/data-contracts.md#contracts-in-this-release)
lists every contract in this release.

## What belongs to this module

| What                     | Where                                               |
| ------------------------ | --------------------------------------------------- |
| Database schema          | `assure`                                            |
| Migrations               | `packages/db/migrations/NNNN_assure_<description>/` |
| Field classification     | `packages/db/classification/assure.ts`              |
| Generated database types | `packages/db/src/generated/assure.ts`               |
| Code                     | `modules/assure/src/`                               |
| Guides                   | `modules/assure/docs/`                              |

## Entry points

| Import                               | Holds                                                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `@pixel-scientists/assure/contracts` | Route and data contracts for lookups, screening, matches, duplicate flags, checklists and visits, and the module's events |
| `@pixel-scientists/assure/server`    | Routes, the registry refresh and screening jobs, and the module's part in subject access and erasure                      |
| `@pixel-scientists/assure/console`   | Staff screens: an application's due diligence page, registry details, possible matches, checklists and visits             |
| `@pixel-scientists/assure/portal`    | Empty in the first release                                                                                                |

Each entry point imports only what the
[grants module's rules](../grants/README.md#entry-points) allow, and
`pnpm check` enforces them.

## Guides

Start at the [Due Diligence guides](docs/README.md).
