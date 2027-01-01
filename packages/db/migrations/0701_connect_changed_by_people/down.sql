-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0701, down.

DROP TRIGGER set_updated_at ON connect.webhook;
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON connect.webhook
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DROP TRIGGER set_updated_at ON connect.api_client;
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON connect.api_client
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
