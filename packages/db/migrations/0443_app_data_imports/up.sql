-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0443, up: bringing data in from other systems (#387, ADR 0067).
--
-- 1. app.import_source: a system a funder brings data from, under the name
--    the funder gives it. A record keeps its reference in that system, so a
--    later file finds the record again.
-- 2. app.import_matching: how the columns of one kind of file match
--    Fairfold's fields, kept under a name for the next file. It holds column
--    headings and the words a system uses for a choice, never a row's value.
-- 3. platform.imports.use opens the page that lists every import. A role
--    that could run either import before gains it.
--
-- Each tool checks and loads its own kinds of file. `kind` is a name from
-- packages/domain/src/platform/imports.ts, which the API checks: a new tool
-- adds a kind there and nothing here.

CREATE TABLE app.import_source (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL
    CONSTRAINT import_source_name_length CHECK (char_length(name) BETWEEN 1 AND 60)
    CONSTRAINT import_source_name_text CHECK (name = btrim(name) AND name !~ '[[:cntrl:]]'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX import_source_name_once ON app.import_source (tenant_id, lower(name));
CREATE INDEX import_source_created_by ON app.import_source (tenant_id, created_by);
CREATE INDEX import_source_updated_by ON app.import_source (tenant_id, updated_by);
SELECT app.enable_tenant_rls('app.import_source');
CREATE TRIGGER set_created_at BEFORE INSERT ON app.import_source
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON app.import_source
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, INSERT (tenant_id, name, created_by, updated_by), UPDATE (name, updated_by), DELETE
   ON app.import_source TO app_api;

CREATE TABLE app.import_matching (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CONSTRAINT import_matching_kind CHECK (kind ~ '^[a-z][a-z_]{1,39}$'),
  name text NOT NULL
    CONSTRAINT import_matching_name_length CHECK (char_length(name) BETWEEN 1 AND 60)
    CONSTRAINT import_matching_name_text CHECK (name = btrim(name) AND name !~ '[[:cntrl:]]'),
  source_id uuid,
  -- [{"field": "email", "heading": "E-mail"}]
  columns jsonb NOT NULL
    CONSTRAINT import_matching_columns CHECK (
      jsonb_typeof(columns) = 'array' AND jsonb_array_length(columns) BETWEEN 1 AND 150
      AND octet_length(columns::text) <= 65536),
  -- [{"field": "legal_form", "value": "Charity", "means": "registered_charity"}]
  choices jsonb NOT NULL DEFAULT '[]'
    CONSTRAINT import_matching_choices CHECK (
      jsonb_typeof(choices) = 'array' AND jsonb_array_length(choices) <= 500
      AND octet_length(choices::text) <= 262144),
  dates text NOT NULL DEFAULT 'day_first'
    CONSTRAINT import_matching_dates CHECK (dates IN ('day_first', 'month_first')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, source_id) REFERENCES app.import_source (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX import_matching_name_once
  ON app.import_matching (tenant_id, kind, lower(name));
CREATE INDEX import_matching_source ON app.import_matching (tenant_id, source_id)
  WHERE source_id IS NOT NULL;
CREATE INDEX import_matching_created_by ON app.import_matching (tenant_id, created_by);
CREATE INDEX import_matching_updated_by ON app.import_matching (tenant_id, updated_by);
SELECT app.enable_tenant_rls('app.import_matching');
CREATE TRIGGER set_created_at BEFORE INSERT ON app.import_matching
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON app.import_matching
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
  INSERT (tenant_id, kind, name, source_id, columns, choices, dates, created_by, updated_by),
  UPDATE (name, source_id, columns, choices, dates, updated_by), DELETE
  ON app.import_matching TO app_api;

ALTER TABLE app.tenant_role NO FORCE ROW LEVEL SECURITY;
UPDATE app.tenant_role
   SET permissions = array_append(permissions, 'platform.imports.use')
 WHERE permissions && ARRAY['crm.imports.run', 'grants.history.load']
   AND NOT 'platform.imports.use' = ANY (permissions);
ALTER TABLE app.tenant_role FORCE ROW LEVEL SECURITY;
