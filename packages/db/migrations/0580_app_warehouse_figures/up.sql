-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0580 (ADR 0130): figures that come back from a funder's own
-- warehouse. A source names one table or view in the dataset or schema a
-- warehouse feed already sends to, the column that holds Fairfold's id for
-- the organisation or application each row is about, and the columns to
-- bring back. The worker reads it on a schedule with the feed's credential,
-- and each read is kept with what it brought or why it failed.
--
-- A figure is never a person's: a source is about organisations or about
-- applications, and the worker leaves out an application a person made for
-- themselves. Figures sit in a table of their own, so a read never touches
-- what staff typed, and removing a source takes its figures off every record.
--
-- app_warehouse reads the figures too, so the funder's reports, and the copy
-- in its own warehouse, say which figure Fairfold was showing and when.

CREATE TABLE app.warehouse_source (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feed_id uuid NOT NULL,
  name text NOT NULL CONSTRAINT warehouse_source_name CHECK (length(name) BETWEEN 1 AND 60),
  -- What each row is about.
  record text NOT NULL CONSTRAINT warehouse_source_record CHECK (record IN ('organisation', 'grant')),
  -- Names in the funder's warehouse, never data.
  table_name text NOT NULL
    CONSTRAINT warehouse_source_table CHECK (table_name ~ '^[A-Za-z_][A-Za-z0-9_]{0,62}$'),
  id_column text NOT NULL
    CONSTRAINT warehouse_source_id_column CHECK (id_column ~ '^[A-Za-z_][A-Za-z0-9_]{0,62}$'),
  date_column text
    CONSTRAINT warehouse_source_date_column CHECK (date_column ~ '^[A-Za-z_][A-Za-z0-9_]{0,62}$'),
  -- The columns to bring back: each one's key, label, hint, type, column and
  -- choices (packages/domain/src/warehouse/figures.ts).
  figures jsonb NOT NULL CONSTRAINT warehouse_source_figures
    CHECK (jsonb_typeof(figures) = 'array' AND jsonb_array_length(figures) BETWEEN 1 AND 20
           AND octet_length(figures::text) <= 65536),
  schedule text NOT NULL CONSTRAINT warehouse_source_schedule
    CHECK (schedule IN ('hourly', 'daily', 'paused')),
  archived_at timestamptz,
  archived_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  CONSTRAINT warehouse_source_archived CHECK ((archived_at IS NULL) = (archived_by IS NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, feed_id) REFERENCES app.warehouse_feed (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, archived_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('app.warehouse_source');
-- Reads name their source, so a source is archived, never deleted.
DROP POLICY tenant_delete ON app.warehouse_source;
CREATE POLICY deny_delete ON app.warehouse_source AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
CREATE INDEX warehouse_source_feed ON app.warehouse_source (tenant_id, feed_id);
CREATE INDEX warehouse_source_created_by ON app.warehouse_source (tenant_id, created_by);
CREATE INDEX warehouse_source_updated_by ON app.warehouse_source (tenant_id, updated_by);
CREATE INDEX warehouse_source_archived_by ON app.warehouse_source (tenant_id, archived_by)
  WHERE archived_by IS NOT NULL;
CREATE TRIGGER set_created_at BEFORE INSERT ON app.warehouse_source
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON app.warehouse_source
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TABLE app.warehouse_read (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL,
  reason text NOT NULL CONSTRAINT warehouse_read_reason CHECK (reason IN ('schedule', 'manual', 'changed')),
  requested_by uuid,
  requested_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'waiting'
    CONSTRAINT warehouse_read_status CHECK (status IN ('waiting', 'succeeded', 'failed')),
  finished_at timestamptz,
  -- What a read that worked found: rows in the table, records given figures,
  -- records whose figures differ from before, and rows it could not use and
  -- why, as {"unknown", "person", "repeated", "values": {"<figure>": count}}.
  row_count integer CONSTRAINT warehouse_read_rows CHECK (row_count >= 0),
  record_count integer CONSTRAINT warehouse_read_records CHECK (record_count BETWEEN 0 AND row_count),
  changed_count integer CONSTRAINT warehouse_read_changed CHECK (changed_count >= 0),
  left_out jsonb CONSTRAINT warehouse_read_left_out
    CHECK (jsonb_typeof(left_out) = 'object' AND octet_length(left_out::text) <= 4096),
  -- Why a read failed, as one of packages/domain's sourceProblems codes.
  problem text CONSTRAINT warehouse_read_problem CHECK (problem ~ '^[a-z_]{1,40}$'),
  CONSTRAINT warehouse_read_requested CHECK ((reason = 'schedule') = (requested_by IS NULL)),
  CONSTRAINT warehouse_read_finished CHECK ((status = 'waiting') = (finished_at IS NULL)),
  CONSTRAINT warehouse_read_failed CHECK ((status = 'failed') = (problem IS NOT NULL)),
  CONSTRAINT warehouse_read_found CHECK (
    (status = 'succeeded') = (row_count IS NOT NULL AND record_count IS NOT NULL
                              AND changed_count IS NOT NULL AND left_out IS NOT NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, source_id) REFERENCES app.warehouse_source (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, requested_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('app.warehouse_read');
DROP POLICY tenant_delete ON app.warehouse_read;
CREATE POLICY deny_delete ON app.warehouse_read AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
-- One read waits for a source at a time.
CREATE UNIQUE INDEX warehouse_read_waiting ON app.warehouse_read (tenant_id, source_id)
  WHERE status = 'waiting';
CREATE INDEX warehouse_read_source ON app.warehouse_read (tenant_id, source_id, requested_at DESC);
CREATE INDEX warehouse_read_requested_by ON app.warehouse_read (tenant_id, requested_by)
  WHERE requested_by IS NOT NULL;
-- A read is finished once, as a feed's run is (migration 0294).
CREATE TRIGGER keep_warehouse_run BEFORE UPDATE ON app.warehouse_read
  FOR EACH ROW EXECUTE FUNCTION app.keep_warehouse_run();

CREATE TABLE app.warehouse_figure (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL,
  organisation_id uuid,
  application_id uuid,
  -- The record's values by figure key, as a record keeps its own fields.
  figures jsonb NOT NULL CONSTRAINT warehouse_figure_figures
    CHECK (jsonb_typeof(figures) = 'object' AND octet_length(figures::text) <= 32768),
  -- The day the warehouse says the figures are for, and when they were read.
  as_of date,
  read_at timestamptz NOT NULL,
  CONSTRAINT warehouse_figure_record CHECK (num_nonnulls(organisation_id, application_id) = 1),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, source_id, organisation_id),
  UNIQUE (tenant_id, source_id, application_id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, source_id) REFERENCES app.warehouse_source (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, organisation_id)
    REFERENCES party.organisation (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE CASCADE
);
SELECT app.enable_tenant_rls('app.warehouse_figure');
CREATE INDEX warehouse_figure_organisation ON app.warehouse_figure (tenant_id, organisation_id)
  WHERE organisation_id IS NOT NULL;
CREATE INDEX warehouse_figure_application ON app.warehouse_figure (tenant_id, application_id)
  WHERE application_id IS NOT NULL;

-- The API sets sources up, asks for reads and shows figures. It takes a
-- removed source's figures away, and never writes one.
GRANT SELECT,
  INSERT (tenant_id, feed_id, name, record, table_name, id_column, date_column, figures, schedule,
          created_by, updated_by),
  UPDATE (name, table_name, id_column, date_column, figures, schedule, archived_at, archived_by,
          updated_by)
  ON app.warehouse_source TO app_api;
GRANT SELECT, INSERT (tenant_id, source_id, reason, requested_by) ON app.warehouse_read TO app_api;
GRANT SELECT, DELETE ON app.warehouse_figure TO app_api;

-- The worker reads the warehouse and keeps what it found.
GRANT SELECT ON app.warehouse_source TO app_worker;
GRANT SELECT, INSERT (tenant_id, source_id, reason),
  UPDATE (status, finished_at, row_count, record_count, changed_count, left_out, problem)
  ON app.warehouse_read TO app_worker;
GRANT SELECT, DELETE,
  INSERT (tenant_id, source_id, organisation_id, application_id, figures, as_of, read_at),
  UPDATE (figures, as_of, read_at)
  ON app.warehouse_figure TO app_worker;
GRANT SELECT (tenant_id, id, name, record, figures, created_at, archived_at)
  ON app.warehouse_source TO app_warehouse;
GRANT SELECT (tenant_id, source_id, organisation_id, application_id, figures, as_of, read_at)
  ON app.warehouse_figure TO app_warehouse;

SELECT pgboss.create_queue('platform.warehouse_read.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.warehouse_read',
  '{"policy": "standard", "deadLetter": "platform.warehouse_read.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('platform.warehouse_read.dead', 'tenant'), ('platform.warehouse_read', 'tenant');
