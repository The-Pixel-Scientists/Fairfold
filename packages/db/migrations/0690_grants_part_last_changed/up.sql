-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- When an award's condition and a colleague's place on an application last
-- changed (#1123), so the API can refuse a save made from an older copy
-- (ADR 0089). Neither column names anybody. A condition goes to a person who
-- asks for their data, and the export job reads that table column by column.

ALTER TABLE grants.award_condition ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON grants.award_condition
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT (updated_at) ON grants.award_condition TO app_worker;

ALTER TABLE grants.application_colleague ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON grants.application_colleague
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
