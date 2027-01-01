-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0733, up: what a task on a rights request was called before it
-- was changed is kept in app.earlier_value (ADR 0141), and goes with the task.

CREATE TRIGGER forget_earlier_values AFTER DELETE ON privacy.request_task
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
