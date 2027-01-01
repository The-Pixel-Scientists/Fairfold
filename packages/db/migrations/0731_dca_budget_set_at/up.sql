-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0731, up: when a project's budget was last saved, so a save made
-- from an older copy of it is refused (ADR 0089). The lines are written again
-- at each save and can all be taken out, so the time is the project's. A
-- budget is no change to the project's own form, whose time it leaves alone.
-- What a note of help given said before is now kept (ADR 0141), and goes with
-- the record.

ALTER TABLE dca.project ADD COLUMN budget_set_at timestamptz;
GRANT UPDATE (budget_set_at) ON dca.project TO app_api;

DROP TRIGGER set_updated_at ON dca.project;
CREATE TRIGGER set_updated_at BEFORE INSERT ON dca.project
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER set_updated_at_on_change BEFORE UPDATE ON dca.project
  FOR EACH ROW WHEN (OLD.budget_set_at IS NOT DISTINCT FROM NEW.budget_set_at)
  EXECUTE FUNCTION app.set_updated_at();

-- A closed project refuses any change, and this one is not a change to it.
ALTER TABLE dca.project DISABLE TRIGGER check_project;
ALTER TABLE dca.project NO FORCE ROW LEVEL SECURITY;
ALTER TABLE dca.budget_line NO FORCE ROW LEVEL SECURITY;
UPDATE dca.project AS p
   SET budget_set_at = l.saved_at
  FROM (SELECT tenant_id, project_id, max(created_at) AS saved_at
          FROM dca.budget_line GROUP BY tenant_id, project_id) AS l
 WHERE l.tenant_id = p.tenant_id AND l.project_id = p.id;
ALTER TABLE dca.project FORCE ROW LEVEL SECURITY;
ALTER TABLE dca.project ENABLE TRIGGER check_project;
ALTER TABLE dca.budget_line FORCE ROW LEVEL SECURITY;

CREATE TRIGGER forget_earlier_values AFTER DELETE ON dca.support
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
