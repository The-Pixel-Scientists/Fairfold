-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0721, up: when a member last chose how often they are emailed
-- about a form (ADR 0089). The worker writes how far they have been told to
-- the same row, and that is no choice of theirs, so it no longer moves the
-- time a save is checked against.

DROP TRIGGER set_updated_at ON forms.form_watcher;
CREATE TRIGGER set_updated_at BEFORE UPDATE OF how_often ON forms.form_watcher
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
