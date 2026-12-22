# What reaches the warehouse

The warehouse is the shared store the tools feed so a funder can report across
them. This page says what CRM sends it, under version 1 of its data contract.

## What CRM sends

| Table              | One row for                                                                                      | Columns                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `crm_list`         | Every CRM list, archived ones included, without its name or description                          | `id`, `archived_at`, `created_at`                                                                                        |
| `crm_list_member`  | Every organisation and person on a CRM list now; a person is counted, not identified             | `id`, `list_id`, `party_kind`, `organisation_id`, `added_at`                                                             |
| `crm_interaction`  | Every item on a record's timeline, without its summary; a person is counted, not identified      | `id`, `party_kind`, `organisation_id`, `kind`, `recorded_in`, `occurred_at`                                              |
| `crm_relationship` | Every relationship between two records, ended ones included; a person is counted, not identified | `id`, `kind`, `kind_label`, `from_kind`, `from_organisation_id`, `to_kind`, `to_organisation_id`, `starts_on`, `ends_on` |
| `crm_merge`        | Every merge of two records, and every merge undone, without which records they were              | `id`, `party_kind`, `action`, `merged_at`                                                                                |

Every column is classified Internal. An organisation goes by its id, which
joins to the shared `organisation` table. A person is counted and never
identified: their row says `person` and the id is left out before anything is
written.

In a warehouse you load or feed, these tables are named
`dim_list`, `brg_list_member`, `fct_interaction`, `brg_relationship` and
`fct_merge`
([warehouse guide](../../../docs/self-hosting/warehouse-snapshot.md)). The
tables are empty if you do not use CRM.

## Questions it answers

- How often did we speak to each organisation, and how?
- Which organisations have we not spoken to this year?
- How many organisations and people are on each list, and how fast do lists
  grow?
- How many trustees, partners or advisers do we record, and which
  organisations are linked?
- How many duplicate records did we tidy up each quarter?

Set these up as [reports](../../../docs/admin/reporting.md) in Reporting, or
query the warehouse directly.

## What the shared record sends

CRM reads the shared record of organisations and people, which has its own
data contract: an organisation's name, status, legal form, website and
register numbers, and a person's id, status and the day they were added. A
person's name, email address and phone number are never in it.

## What never reaches the warehouse

A data contract can publish only columns classified Public or Internal. For
CRM these stay out:

- A person's name, email address, phone number and id, and an organisation's
  contacts.
- Staff's summaries of notes, calls, meetings and emails, and every logged
  email.
- Imports and their rows, which hold the cells from your files.
- External ids and links to other systems.
- Who added, merged or recorded anything, and which records were merged.
- A list's or segment's name and description. They are your set-up, and
  people write names in them.

## How you can check this

- The contract: `crmContract` in `packages/domain/src/warehouse/registry.ts`,
  and each column's source in `packages/domain/src/warehouse/crm.ts`. The
  **Data contracts** pages in Reporting show the same thing.
- The classification of every CRM table and column, with its retention rule:
  `packages/db/classification/crm.ts`.
- What the database lets a feed read: migration
  `0404_app_warehouse_records`, column by column.
- The tests: `modules/crm/src/server/warehouse.integration.test.ts`.
