-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0710, down.

DROP TRIGGER set_updated_at_on_change ON finder.bid;
DROP TRIGGER set_updated_at ON finder.bid;
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finder.bid
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
ALTER TABLE finder.bid DROP COLUMN questions_changed_at;
