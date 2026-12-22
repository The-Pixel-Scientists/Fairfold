# ADR 0061: Scheduled feeds to a funder's own warehouse

- **Status:** proposed; how often a feed runs and what a run reads are amended by
  [ADR 0085](0085-feeds-soon-after-a-change.md)
- **Date:** 2026-12-15
- **Deciders:** Aaron Gardner

## Context

Issue #214 asks for a reporting copy of Fairfold that a funder can blend
with their own data. Aaron decided on 13 December 2026 that production
stays on Cloud SQL with its own backups, and that BigQuery (or any
warehouse) is the reporting copy, never the backup. He asked for a star
schema throughout: `dim_` tables kept as slowly changing dimensions with a
`_sk` surrogate key, `valid_from`, `valid_to` and `is_current`, `fct_`,
`brg_` and `agg_` tables, and a `_current` view for each dimension.
Personal data stays out unless the funder switches it on.

Part one of #214 built that model as a download: the warehouse snapshot
(`GET /console/warehouse/snapshot`, `docs/self-hosting/warehouse-snapshot.md`).
A download needs a person to fetch it. Funders who run a warehouse want it
kept up to date without anyone pressing a button.

Constraints:

- [ADR 0010](0010-authentication-security-rules.md): secrets as files;
  the outbound client checks every address it connects to.
- [ADR 0011](0011-backups-and-recovery.md): keys that seal data are escrowed and
  versioned.
- The worker connects as `app_worker`, whose rights are kept narrow on
  purpose: it reads the tables its jobs need and no more. A feed reads
  every table in the model, which `app_worker` must not be able to do for
  every other job it runs.

## Decision

### A feed is a stored destination and a schedule

`app.warehouse_feed` holds, per tenant, up to five feeds. Each names a
kind (`bigquery` or `postgres`), a target (BigQuery project and dataset, or
PostgreSQL host, port, database, schema, user and TLS), a credential and a
schedule (`hourly`, `daily` or `paused`). Tenant admins manage them on the
Data page with the new permission `platform.warehouse_feeds.manage`;
creating, changing and archiving a feed asks for step-up.

The credential is one of:

- `key`: a Google service account key (BigQuery) or a password
  (PostgreSQL), sealed with AES-256-GCM under a key derived (HKDF,
  `tps-warehouse-feed-credential`) from `TPS_WAREHOUSE_SECRET`, versioned
  like `TPS_CONNECT_SECRET`. The additional data binds the ciphertext to
  its feed and tenant. The API never reads `sealed_credential` back: only
  the worker can, and the column is not kept in audit records.
- `hosting`: the identity of the machine Fairfold runs on, through the
  metadata server, for BigQuery only. Off unless the operator sets
  `TPS_WAREHOUSE_HOSTING_IDENTITY=1`, because on a shared host that
  identity is the operator's, not the funder's.

Without `TPS_WAREHOUSE_SECRET` the Data page says feeds are not set up and
no feed can be made.

### A run sends what changed since the last good run

`app.warehouse_run` records each run: why (`schedule` or `manual`), its
status, the change window it sent, the row count and whether it sent the
whole model. A finished run cannot change, and only one run per feed can
wait at a time.

A scan every hour (`platform.warehouse_fan_out` at 40 minutes past, then
`platform.warehouse_scan` per tenant) queues a run for each feed whose
schedule is due: hourly feeds after 50 minutes, daily after 23 hours and
50 minutes. "Send now" queues a manual run.

The run job (`platform.warehouse_feed`) builds the same model the snapshot
does. It sends the whole model the first time, and again whenever the feed's
target changed (the feed's `generation`) or the model's version did; after
that it sends only rows changed since the last good run. When nothing
changed, the run succeeds without connecting to the warehouse.

Each destination gets the model's tables, the `_current` views and a
`fairfold_feed` table recording each load, so a funder's own jobs can tell
when the copy was last refreshed.

- **BigQuery:** loads newline-delimited JSON into a staging table per table,
  then one script merges history tables on their key and replaces derived
  ones. The service account needs BigQuery Data Editor on the dataset and
  BigQuery Job User on the project.
- **PostgreSQL:** one remote transaction creates the schema and tables if
  missing, adds new columns, upserts history tables and replaces derived
  ones. TLS is required and the server's name is checked; a public address
  only, unless `TPS_WAREHOUSE_PRIVATE_NETWORK=1`, which also allows TLS off.

Failures are recorded on the run with a problem code the console explains
(signed out, not allowed, unreachable, refused the data and so on), never
the remote server's own message.

### The worker reads the model as `app_warehouse`

Roles script version 9 adds `app_warehouse`, a `NOLOGIN` role like
`app_operator`: `app_worker` may `SET ROLE` to it but does not inherit its
rights. It can read the 29 source tables the model uses, the tenant's time
zone and fiscal year, and which modules are on, and it can write nothing.
The run job enters it with `SET LOCAL ROLE` inside its transaction
(`asWarehouseReader`) and leaves it before recording the result. Row-level
security still applies, so a run reads its own tenant alone.

## Consequences

- Funders get a warehouse that keeps itself current, in the same star
  schema as the snapshot, without TPS running a pipeline for them.
- Operators must set and escrow `TPS_WAREHOUSE_SECRET` in the API and the
  worker. Compose (stack and self-host kit) and the Helm chart carry it;
  `./fairfold install` makes it on upgrade. The GCP Terraform root does not
  yet, so feeds stay off on a managed cell until it does.
- While the secret is set, the worker may reach public addresses on 443
  and 5432. The Helm network policy opens exactly that.
- The roles script must run before migration 0294, as it always does in
  `prepare`.
- Personal data follows the snapshot: none is sent until the funder
  switches it on, as the amendment below sets out.

## Amendment, 22 December 2026: personal data by choice (#368)

A funder may choose to send names, contact details and addresses to its own
warehouse. It is off until somebody holding
`platform.warehouse_feeds.manage` reads a warning, says so and confirms it
is them. `app.warehouse_personal_choice` keeps a row for each choice, with
who and when, which nobody can change or delete. The newest is in force.

- The personal tables (`dim_person_details`, `dim_organisation_address`) are
  a list of their own, `packages/domain/src/warehouse/personal.ts`, outside
  the model. A data contract cannot name one, a report cannot read one, and
  a column whose source is special category or not classified is refused.
- **Nothing personal is kept as a version.** A dimension that remembers old
  names would hold on to somebody after their erasure. Each run reads the
  tables, replaces them whole and keeps a SHA-256 digest of what it sent, so
  the next run knows whether to send again.
- `app_worker` reads them, and migration 0407 lets it read the parts of an
  organisation's address it could not before. `app_warehouse` gains no right
  to them.
- Turning it off gives every live feed a run that empties the tables, paused
  feeds included. While a feed still owes one, because its run failed or had
  already started, the schedule asks for another, an hour after a failure.
- What Fairfold cannot reach stays with the funder: backups, copies made in
  the warehouse, files already downloaded, a destination a feed has left, and
  archived feeds. The warning says so before anyone turns it on.
