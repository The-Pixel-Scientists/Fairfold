-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0311 (issue 192): saved dashboards. A dashboard is a named,
-- ordered set of warehouse reports, each drawn as a bar chart or a table.
-- It keeps no figure: opening it runs each report, as running one does,
-- so every figure is worked out from the warehouse when it is read (ADR
-- 0032). Its owner sees it; so does a team it is shared with, or everyone
-- in the funder who reads reports. The API decides who sees which; the
-- database keeps each row to its tenant.

CREATE TABLE insight.dashboard (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT dashboard_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  description text CHECK (char_length(description) BETWEEN 1 AND 2000)
    CONSTRAINT dashboard_description_text CHECK (description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  shared_with text NOT NULL DEFAULT 'owner'
    CHECK (shared_with IN ('owner', 'team', 'everyone')),
  team_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT dashboard_team CHECK ((shared_with = 'team') = (team_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, team_id) REFERENCES app.team (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX dashboard_team ON insight.dashboard (tenant_id, team_id) WHERE team_id IS NOT NULL;
SELECT app.enable_tenant_rls('insight.dashboard');
CREATE TRIGGER set_created_at BEFORE INSERT ON insight.dashboard
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON insight.dashboard
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, name, description, shared_with, team_id, created_by, updated_by),
      UPDATE (name, description, shared_with, team_id, updated_by)
   ON insight.dashboard TO app_api;

CREATE TABLE insight.dashboard_tile (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dashboard_id uuid NOT NULL,
  report_id uuid NOT NULL,
  chart text NOT NULL CHECK (chart IN ('bar', 'table')),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 19),
  UNIQUE (tenant_id, id),
  UNIQUE (dashboard_id, position),
  FOREIGN KEY (tenant_id, dashboard_id) REFERENCES insight.dashboard (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, report_id) REFERENCES insight.report_definition (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX dashboard_tile_report ON insight.dashboard_tile (tenant_id, report_id);
SELECT app.enable_tenant_rls('insight.dashboard_tile');
GRANT SELECT, DELETE, INSERT (tenant_id, dashboard_id, report_id, chart, position)
   ON insight.dashboard_tile TO app_api;
-- A tile is replaced, never changed in place.
CREATE POLICY deny_update ON insight.dashboard_tile AS RESTRICTIVE FOR UPDATE
  TO app_api, app_worker, app_queue, app_auth USING (false);
