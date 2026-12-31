-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- When a budget line and an instalment last changed (#1123). A grant's budget
-- and its payment schedule are each read and saved whole, so a page opened
-- before a colleague's save put back everything they had just altered. These
-- let the API refuse that save (ADR 0089). Neither column names anybody.

ALTER TABLE grants.budget_line ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON grants.budget_line
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

ALTER TABLE grants.payment ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON grants.payment
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
