# Reporting

Reporting turns what the other tools hold into reports, dashboards, equality
monitoring totals and files for regulators. See the
[Reporting guides](../../../modules/insight/docs/README.md). This page describes
v1.2.2.

## Personal data it holds

None. The records of processing list 8 `insight` tables, all internal: reports,
their runs and schedules, dashboards, rules for hiding small numbers, and
publications.

## Controls beyond the platform baseline

- Reporting is off until an administrator switches it on.
- Equality monitoring answers are counted inside the console and never go to the
  warehouse. Small numbers are hidden
  ([ADR 0032](../../adr/0032-equality-and-monitoring-data.md), still proposed).
- The warehouse holds no names or contact details unless the organisation
  [turns personal data on](../../admin/exports.md#personal-data-in-your-warehouse).
- A file for a regulator is prepared, and a named person checks and submits it.
  Nothing is sent by itself.

## Row-level security and audit

- Each table has a policy and a cross-tenant denial test in
  `packages/db/test/insight/`.
- Report changes, runs, schedules and publications write audit events:
  `modules/insight/src/contracts/audit.ts` names them.

## Open items

- Warehouse snapshots and feeds belong to the platform:
  [Warehouse snapshot](../../self-hosting/warehouse-snapshot.md),
  [ADR 0061](../../adr/0061-warehouse-feeds.md) and
  [ADR 0085](../../adr/0085-feeds-soon-after-a-change.md). Once data has left for
  your own warehouse, looking after it is yours.
