-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0735, up: what a grantee's note on a figure said before they
-- changed it is kept in app.earlier_value (ADR 0141), and goes with the figure.

CREATE TRIGGER forget_earlier_values AFTER DELETE ON impact.reported_figure
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
