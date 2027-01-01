-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0701, up: `updated_at` on an API client and on a webhook says
-- when what it is set up to do last changed, which a save is checked against
-- (ADR 0089). It also moved each time a client asked for a token and each
-- time a delivery failed or got through, so a form open for a minute beside a
-- busy client would have been refused for no change at all.

DROP TRIGGER set_updated_at ON connect.api_client;
CREATE TRIGGER set_updated_at
  BEFORE INSERT OR UPDATE OF name, permissions, ceiling, requests_per_minute,
    changes_approved_by, revoked_at, updated_by
  ON connect.api_client
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DROP TRIGGER set_updated_at ON connect.webhook;
CREATE TRIGGER set_updated_at
  BEFORE INSERT OR UPDATE OF url, event_types, paused, disabled_at, removed_at, secret, updated_by
  ON connect.webhook
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
