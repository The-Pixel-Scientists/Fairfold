-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0700, up: what a saved matching of a file's columns said before
-- somebody saved another over it is kept with the event that says who did
-- (ADR 0141). Those words go with the matching when it is removed.

CREATE TRIGGER forget_earlier_values AFTER DELETE ON app.import_matching
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
