# Reporting

Reporting turns what the other tools hold into figures a funder can
use: a copy of its data for analysis, reports, fair-funding figures with
small numbers hidden, and files for regulators that a named person checks and
submits. It never sends data anywhere by itself.

## What the first release includes

- Data contract pages, which say what each tool may add to the warehouse.
- The warehouse snapshot: a file you download and load into a separate
  database.
- Reports on the warehouse, which analysts set up and anyone who reads
  reports opens: a warehouse report shows its figures as it opens, and can
  be emailed weekly or monthly. Dashboards put saved reports side by side.
- Fair-funding monitoring reports from equality monitoring answers, counted
  inside the console with small numbers hidden.
- Preparing 360Giving files, a draft of the SORP grant-making note and annual
  return figures, for a named person to check and submit.
- Starter dashboards in an optional BI service, run beside the platform
  ([BI service](../../infra/bi/README.md)).

Keeping a funder's own warehouse (BigQuery or PostgreSQL) up to date soon
after a change, hourly or daily is a platform feature on the **Data** page
([ADR 0061](../../docs/adr/0061-warehouse-feeds.md),
[ADR 0085](../../docs/adr/0085-feeds-soon-after-a-change.md)), not part of this tool.

## What comes later

- Personal data in the warehouse, which a funder would have to choose.

## Switching it on

No tenant has this tool until a tenant admin or the operator switches it on
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)), as
[Modules](../../docs/admin/modules.md) describes. While it is off, its
screens are hidden and its routes answer 404. Its data stays, and returns
when it is switched back on.

## Organisations and people

Organisations and people belong to the `party` module
([ADR 0017](../../docs/adr/0017-bespoke-crm-party-core.md)). This module
reads them only through the rows party's contracts give the warehouse, and
never changes party tables.

## What reaches the warehouse

Every tool adds to the warehouse only through its data contract, defined in
[`packages/domain/src/warehouse/`](../../packages/domain/src/warehouse/). A
contract carries public and internal columns only. Special category data,
including equality monitoring answers and every figure counted from them,
never enters the warehouse
([ADR 0032](../../docs/adr/0032-equality-and-monitoring-data.md)).
[Data contracts](docs/data-contracts.md) lists each contract, table by
table, and what never goes in.

## What belongs to this module

| What                     | Where                                                |
| ------------------------ | ---------------------------------------------------- |
| Database schema          | `insight`                                            |
| Migrations               | `packages/db/migrations/NNNN_insight_<description>/` |
| Field classification     | `packages/db/classification/insight.ts`              |
| Generated database types | `packages/db/src/generated/insight.ts`               |
| Code                     | `modules/insight/src/`                               |
| Guides                   | `modules/insight/docs/`                              |

## Entry points

| Import                                | Holds                                                                                                                          |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `@pixel-scientists/insight/contracts` | Route and data contracts for data contract pages, reports and their runs, monitoring, small-number thresholds and publications |
| `@pixel-scientists/insight/server`    | Routes and services, and the publication preparation job                                                                       |
| `@pixel-scientists/insight/console`   | Staff screens: data contracts, reports, monitoring, thresholds and publications                                                |
| `@pixel-scientists/insight/portal`    | Empty in the first release                                                                                                     |

Each entry point imports only what the
[grants module's rules](../grants/README.md#entry-points) allow, and
`pnpm check` enforces them.

## Guides

Start at the [Reporting guides](docs/README.md).
