-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0230, up: a grantee's spending over time.
--
-- Migration 0216 keeps only what has been spent on each budget line so far,
-- overwritten at each save, so neither the grantee nor the funder could see
-- how spending moved. Each save now also records a spending report: what
-- had been spent up to a date the grantee gives, in all and by line, beside
-- what was committed then. One report a date: saving again for the same
-- date replaces that date's figures.
--
-- A report copies each line's category and period rather than naming the
-- line, because staff replace a budget whole (migration 0132): the history
-- must outlive the lines it was reported against. The lines are kept as a
-- JSON array of {category, year, quarter, committedMinor, actualMinor},
-- written only by the API.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

CREATE TABLE grants.spend_report (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  period_end date NOT NULL,
  actual_minor bigint NOT NULL CHECK (actual_minor BETWEEN 0 AND 100000000000000),
  committed_minor bigint NOT NULL CHECK (committed_minor BETWEEN 0 AND 100000000000000),
  lines jsonb NOT NULL
    CONSTRAINT spend_report_lines CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) <= 200),
  reported_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT spend_report_once UNIQUE (tenant_id, application_id, period_end),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, reported_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX spend_report_reported_by ON grants.spend_report (tenant_id, reported_by);
SELECT app.enable_tenant_rls('grants.spend_report');
SELECT app.deny_command('grants.spend_report', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.spend_report
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.spend_report
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

GRANT SELECT,
      INSERT (tenant_id, application_id, period_end, actual_minor, committed_minor, lines,
              reported_by),
      UPDATE (actual_minor, committed_minor, lines, reported_by)
   ON grants.spend_report TO app_api;
