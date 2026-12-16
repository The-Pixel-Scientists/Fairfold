-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0293 (#214): the warehouse keeps history. Each time a warehouse
-- row's published values change, Fairfold keeps a new version of it and
-- closes the last one, so a funder's warehouse can show how any grant,
-- organisation or payment stood on any day. A version holds only the values
-- the warehouse publishes, which are public or internal (ADR 0016), never
-- personal or special category data.
--
-- `sk` is the surrogate key a published row carries (<entity>_sk). Every
-- insert, and every close, takes the next `change_seq`, so a feed sends
-- exactly the versions that are new or closed since the last number it sent.

CREATE SEQUENCE app.warehouse_change_seq AS bigint;

CREATE TABLE app.warehouse_version (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sk bigint GENERATED ALWAYS AS IDENTITY,
  change_seq bigint NOT NULL DEFAULT nextval('app.warehouse_change_seq'),
  -- The model's own table name (packages/domain/src/warehouse), not the published one.
  table_name text NOT NULL CONSTRAINT warehouse_version_table CHECK (table_name ~ '^[a-z][a-z0-9_]{0,62}$'),
  row_id text NOT NULL CONSTRAINT warehouse_version_row CHECK (row_id ~ '^[A-Za-z0-9:_-]{1,200}$'),
  -- SHA-256 of the published values, to tell a change from none.
  row_hash bytea NOT NULL CONSTRAINT warehouse_version_hash CHECK (octet_length(row_hash) = 32),
  row_values jsonb NOT NULL CONSTRAINT warehouse_version_values
    CHECK (jsonb_typeof(row_values) = 'object' AND octet_length(row_values::text) <= 262144),
  valid_from timestamptz NOT NULL,
  valid_to timestamptz,
  CONSTRAINT warehouse_version_period CHECK (valid_to IS NULL OR valid_to >= valid_from),
  UNIQUE (tenant_id, id),
  UNIQUE (sk),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT
);
ALTER SEQUENCE app.warehouse_change_seq OWNED BY app.warehouse_version.change_seq;
-- One open version of a row at a time.
CREATE UNIQUE INDEX warehouse_version_open
  ON app.warehouse_version (tenant_id, table_name, row_id) WHERE valid_to IS NULL;
CREATE INDEX warehouse_version_rows ON app.warehouse_version (tenant_id, table_name, row_id, valid_from);
CREATE INDEX warehouse_version_changes ON app.warehouse_version (tenant_id, change_seq);
SELECT app.enable_tenant_rls('app.warehouse_version');
SELECT app.deny_command('app.warehouse_version', 'DELETE');

-- A version only ever closes, once; closing it takes a new change number.
CREATE FUNCTION app.keep_warehouse_version()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  -- Setting a version to what it already is changes nothing.
  IF ROW(NEW.*) IS NOT DISTINCT FROM ROW(OLD.*) THEN
    RETURN NEW;
  END IF;
  IF OLD.valid_to IS NOT NULL OR NEW.valid_to IS NULL
     OR (NEW.tenant_id, NEW.id, NEW.sk, NEW.table_name, NEW.row_id, NEW.row_hash, NEW.row_values,
         NEW.valid_from)
        IS DISTINCT FROM
        (OLD.tenant_id, OLD.id, OLD.sk, OLD.table_name, OLD.row_id, OLD.row_hash, OLD.row_values,
         OLD.valid_from) THEN
    RAISE EXCEPTION 'A warehouse version only closes, once.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  NEW.change_seq := nextval('app.warehouse_change_seq');
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_warehouse_version BEFORE UPDATE ON app.warehouse_version
  FOR EACH ROW EXECUTE FUNCTION app.keep_warehouse_version();

-- The API keeps versions when an admin downloads the snapshot; the worker
-- when it feeds a warehouse.
GRANT SELECT, INSERT (tenant_id, table_name, row_id, row_hash, row_values, valid_from),
  UPDATE (valid_to) ON app.warehouse_version TO app_api, app_worker;
GRANT USAGE ON SEQUENCE app.warehouse_change_seq TO app_api, app_worker;
