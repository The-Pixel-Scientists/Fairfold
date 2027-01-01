-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0721, down: every write to the row moves its time again.

DROP TRIGGER set_updated_at ON forms.form_watcher;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON forms.form_watcher
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
