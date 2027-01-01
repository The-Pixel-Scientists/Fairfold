-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0734, up: the name and address a declaration had before it was
-- put right are kept in app.earlier_value (ADR 0141), and go when the
-- declaration's own are emptied. A declaration is never deleted.

CREATE TRIGGER forget_earlier_values AFTER UPDATE OF emptied_at ON fundraising.declaration
  FOR EACH ROW WHEN (NEW.emptied_at IS NOT NULL)
  EXECUTE FUNCTION app.forget_earlier_values();
