-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0661, up: a group's history shows what a decision's wording said
-- before somebody corrected it (ADR 0141). Those words go with the decision
-- when it is removed.

CREATE TRIGGER forget_earlier_values AFTER DELETE ON governance.decision_record
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
