-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0475, up: a member's own calendar link (ADR 0093). A calendar
-- app reads the link again and again, so a shift, an interview or a meeting
-- that moves in Fairfold moves in the calendar too.
--
-- A member has at most one link for the console and one for the portal. The
-- link's secret is kept as its SHA-256 hash alone: it is shown once, when it
-- is made, and making another replaces the row. A link says only who is
-- asking. What it gives is read as that member, under their own permissions,
-- each time, so it gives nothing once their membership ends.
--
-- app_api looks a link up by its hash in the tenant the link names, under
-- row-level security, and notes when it was last read. app_worker reads
-- everything but the hash, for the copy of their data a person asks for.

CREATE TABLE app.calendar_feed (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL,
  app text NOT NULL CONSTRAINT calendar_feed_app CHECK (app IN ('console', 'portal')),
  token_hash bytea NOT NULL
    CONSTRAINT calendar_feed_token_hash CHECK (octet_length(token_hash) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- To the hour or so, so that a calendar app that asks often writes little.
  last_read_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT calendar_feed_once UNIQUE (tenant_id, membership_id, app),
  CONSTRAINT calendar_feed_token UNIQUE (tenant_id, token_hash),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('app.calendar_feed');
CREATE TRIGGER set_created_at BEFORE INSERT ON app.calendar_feed
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, DELETE, INSERT (tenant_id, membership_id, app, token_hash), UPDATE (last_read_at)
   ON app.calendar_feed TO app_api;
GRANT SELECT (tenant_id, id, membership_id, app, created_at, last_read_at)
   ON app.calendar_feed TO app_worker;
