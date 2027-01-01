-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0731, down.

DROP TRIGGER forget_earlier_values ON dca.support;
DROP TRIGGER set_updated_at_on_change ON dca.project;
DROP TRIGGER set_updated_at ON dca.project;
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON dca.project
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
ALTER TABLE dca.project DROP COLUMN budget_set_at;
