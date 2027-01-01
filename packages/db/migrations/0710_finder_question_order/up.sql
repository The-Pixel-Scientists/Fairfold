-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0710, up: when a bid's list of questions last changed (ADR 0089).
-- Putting the questions in order replaces the whole order, so it needs one
-- time for the list, which moves when a question is added, moved or taken
-- out. A question's own updated_at will not do: an answer written to one
-- would refuse a new order. Nor will the bid's, and for the same reason the
-- bid's own time stays put when only this one moves.

ALTER TABLE finder.bid ADD COLUMN questions_changed_at timestamptz NOT NULL DEFAULT now();
GRANT UPDATE (questions_changed_at) ON finder.bid TO app_api;

DROP TRIGGER set_updated_at ON finder.bid;
CREATE TRIGGER set_updated_at BEFORE INSERT ON finder.bid
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER set_updated_at_on_change BEFORE UPDATE ON finder.bid
  FOR EACH ROW WHEN (NEW.questions_changed_at IS NOT DISTINCT FROM OLD.questions_changed_at)
  EXECUTE FUNCTION app.set_updated_at();
