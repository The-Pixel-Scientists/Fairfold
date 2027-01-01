-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0680, up: what a saved view was called and showed before its
-- owner changed it is kept (ADR 0141). Those words go with the view when it
-- is deleted.

CREATE TRIGGER forget_earlier_values AFTER DELETE ON grants.saved_view
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
