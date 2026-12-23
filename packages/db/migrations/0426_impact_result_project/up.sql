-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0426, up: a result may come from one of the charity's own
-- projects (ADR 0074), so what direct work achieved is reported against the
-- same frameworks as what grants achieved. Such a result names the project
-- and its source is project. Like a result from a grantee's report, the pair
-- is set when the result is recorded and never changes.
--
-- The project is named by its id alone, with no foreign key, as an
-- application is: Activities answers for it, and the server checks it
-- through Activities' own server (ADR 0016).
--
-- app_api, which already records results, may now set the column when it
-- inserts one; no role gains any other right. Results keep their row-level
-- security, policies and triggers.

ALTER TABLE impact.result
  ADD COLUMN project_id uuid,
  DROP CONSTRAINT result_source_check,
  ADD CONSTRAINT result_source_check
    CHECK (source IN ('manual', 'monitoring_report', 'project')),
  ADD CONSTRAINT result_project_source
    CHECK ((source = 'project') = (project_id IS NOT NULL));

CREATE INDEX result_project ON impact.result (tenant_id, project_id)
  WHERE project_id IS NOT NULL;

GRANT INSERT (project_id) ON impact.result TO app_api;
