-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0660, up: a rights request's history shows what its summary said
-- before somebody changed it (ADR 0141). Those words go with the request when
-- its time is up.

CREATE TRIGGER forget_earlier_values AFTER DELETE ON privacy.rights_request
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
