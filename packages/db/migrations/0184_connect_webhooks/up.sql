-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0184, up: connect's webhooks and their delivery log (ADR 0034,
-- ADR 0044). Lists and caps copy the contracts in
-- modules/connect/src/contracts; test/connect/contracts.test.ts reads them
-- back.
--
-- A webhook belongs to one API client for life. Its signing secret is kept
-- sealed (AES-256-GCM, with the key version beside it), and app_api, which
-- writes it, has no grant to read it back: only the worker, which signs,
-- reads it. A new secret moves the last one aside for 24 hours, during which
-- the worker signs with both.
--
-- The delivery log holds ids, codes, times and status codes: never a body,
-- a header or an address. Rows are kept 30 days, and the worker deletes
-- only rows older than that. Every table is a tenant table under
-- app.enable_tenant_rls(), with column grants, and none names a party.

-- A webhook keeps its client. removed_at and disabled_at take the
-- database's time; a removed webhook changes no more. A new secret keeps the
-- one before it for 24 hours and records when it was made.
CREATE FUNCTION connect.keep_webhook()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'A removed webhook never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.client_id IS DISTINCT FROM OLD.client_id THEN
    RAISE EXCEPTION 'A webhook keeps its API client.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.removed_at IS NOT NULL THEN
    NEW.removed_at := pg_catalog.now();
  END IF;
  IF NEW.disabled_at IS NOT NULL AND OLD.disabled_at IS NULL THEN
    NEW.disabled_at := pg_catalog.now();
  END IF;
  IF NEW.failing_since IS NOT NULL AND OLD.failing_since IS NULL THEN
    NEW.failing_since := pg_catalog.now();
  ELSIF NEW.failing_since IS NOT NULL THEN
    NEW.failing_since := OLD.failing_since;
  END IF;
  IF NEW.secret IS DISTINCT FROM OLD.secret THEN
    IF NEW.secret IS NULL THEN
      RAISE EXCEPTION 'A webhook keeps a signing secret once it has one.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    NEW.secret_rotated_at := pg_catalog.now();
    NEW.previous_secret := OLD.secret;
    NEW.previous_secret_key_version := OLD.secret_key_version;
    NEW.previous_secret_until :=
      CASE WHEN OLD.secret IS NULL THEN NULL ELSE pg_catalog.now() + interval '24 hours' END;
  ELSE
    NEW.secret_key_version := OLD.secret_key_version;
    NEW.secret_rotated_at := OLD.secret_rotated_at;
    NEW.previous_secret := OLD.previous_secret;
    NEW.previous_secret_key_version := OLD.previous_secret_key_version;
    NEW.previous_secret_until := OLD.previous_secret_until;
  END IF;
  RETURN NEW;
END
$function$;

CREATE TABLE connect.webhook (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL,
  url text NOT NULL
    CONSTRAINT webhook_url_check CHECK (
      char_length(url) BETWEEN 9 AND 2000 AND url ~ '^https://[^[:space:]#@\\]+$'),
  event_types text[] NOT NULL
    CONSTRAINT webhook_event_types_check CHECK (
      array_ndims(event_types) = 1 AND cardinality(event_types) BETWEEN 1 AND 50
      AND array_to_string(event_types, ' ')
          ~ '^[a-z]+\.[a-z][a-z_]*\.v[1-9][0-9]*( [a-z]+\.[a-z][a-z_]*\.v[1-9][0-9]*)*$'),
  paused boolean NOT NULL DEFAULT false,
  failing_since timestamptz,
  disabled_at timestamptz,
  removed_at timestamptz,
  secret bytea CHECK (octet_length(secret) BETWEEN 29 AND 512),
  secret_key_version smallint CHECK (secret_key_version BETWEEN 1 AND 255),
  secret_rotated_at timestamptz,
  previous_secret bytea,
  previous_secret_key_version smallint,
  previous_secret_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT webhook_secret_whole CHECK (
    (secret IS NULL) = (secret_key_version IS NULL)
    AND (secret IS NULL) = (secret_rotated_at IS NULL)),
  CONSTRAINT webhook_previous_secret_whole CHECK (
    (previous_secret IS NULL) = (previous_secret_key_version IS NULL)
    AND (previous_secret IS NULL) = (previous_secret_until IS NULL)),
  FOREIGN KEY (tenant_id, client_id) REFERENCES connect.api_client (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX webhook_url_unique ON connect.webhook (tenant_id, client_id, url)
  WHERE removed_at IS NULL;
SELECT app.enable_tenant_rls('connect.webhook');
SELECT app.deny_command('connect.webhook', 'DELETE');
CREATE TRIGGER refuse_revoked_client BEFORE INSERT ON connect.webhook
  FOR EACH ROW EXECUTE FUNCTION connect.refuse_revoked_client();
CREATE TRIGGER set_created_at BEFORE INSERT ON connect.webhook
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON connect.webhook
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER keep_webhook BEFORE UPDATE ON connect.webhook
  FOR EACH ROW EXECUTE FUNCTION connect.keep_webhook();
-- app_api writes a sealed secret and never reads one back.
GRANT SELECT (tenant_id, id, client_id, url, event_types, paused, failing_since, disabled_at,
              removed_at, secret_rotated_at, created_at, created_by, updated_at, updated_by),
      INSERT (tenant_id, client_id, url, event_types, created_by, updated_by),
      UPDATE (url, event_types, paused, failing_since, disabled_at, removed_at, secret,
              secret_key_version, updated_by)
   ON connect.webhook TO app_api;
-- The worker signs with the secrets and switches a failing webhook off.
GRANT SELECT, UPDATE (failing_since, disabled_at) ON connect.webhook TO app_worker;

-- One event for one webhook. The consumer makes it once (the unique index
-- makes a redelivered event a no-op), and a re-send makes another that
-- names the first. state and code come from the lists in the contracts.
CREATE TABLE connect.webhook_delivery (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id uuid NOT NULL,
  event_id uuid NOT NULL,
  event_type text NOT NULL
    CHECK (event_type ~ '^[a-z]+\.[a-z][a-z_]*\.v[1-9][0-9]*$' AND char_length(event_type) <= 100),
  sequence bigint NOT NULL CHECK (sequence > 0),
  resent_from uuid,
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'delivered', 'failed', 'skipped')),
  code text CONSTRAINT webhook_delivery_code_check CHECK (code IN ('timeout', 'connection_failed', 'address_refused', 'tls_failed', 'redirect', 'http_error', 'permission_lost', 'record_unreachable', 'event_gone', 'webhook_stopped')),
  next_attempt_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, webhook_id, id),
  CONSTRAINT webhook_delivery_skipped_has_code CHECK (state <> 'skipped' OR code IS NOT NULL),
  CONSTRAINT webhook_delivery_next_only_pending CHECK (
    next_attempt_at IS NULL OR state = 'pending'),
  FOREIGN KEY (tenant_id, webhook_id) REFERENCES connect.webhook (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, webhook_id, resent_from)
    REFERENCES connect.webhook_delivery (tenant_id, webhook_id, id) ON DELETE SET NULL (resent_from)
);
CREATE UNIQUE INDEX webhook_delivery_once ON connect.webhook_delivery (tenant_id, webhook_id, event_id)
  WHERE resent_from IS NULL;
CREATE INDEX webhook_delivery_newest ON connect.webhook_delivery (tenant_id, webhook_id, created_at DESC, id);
CREATE INDEX webhook_delivery_expiry ON connect.webhook_delivery (tenant_id, created_at);
SELECT app.enable_tenant_rls('connect.webhook_delivery');
CREATE POLICY webhook_delivery_delete_expired ON connect.webhook_delivery AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker USING (created_at < now() - interval '30 days');
CREATE TRIGGER set_created_at BEFORE INSERT ON connect.webhook_delivery
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON connect.webhook_delivery
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
-- app_api reads the log and makes a re-send; the worker does the rest.
GRANT SELECT, INSERT (tenant_id, webhook_id, event_id, event_type, sequence, resent_from)
   ON connect.webhook_delivery TO app_api;
GRANT SELECT, DELETE,
      INSERT (tenant_id, webhook_id, event_id, event_type, sequence, state, code),
      UPDATE (state, code, next_attempt_at)
   ON connect.webhook_delivery TO app_worker;

-- One try at a delivery: when, how long it took, the receiver's status code
-- if it answered, and a code for what went wrong. Never a body or a header.
CREATE TABLE connect.webhook_attempt (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL,
  number smallint NOT NULL CHECK (number BETWEEN 1 AND 8),
  http_status smallint CHECK (http_status BETWEEN 100 AND 599),
  duration_ms integer NOT NULL CHECK (duration_ms >= 0),
  code text CONSTRAINT webhook_attempt_code_check CHECK (code IN ('timeout', 'connection_failed', 'address_refused', 'tls_failed', 'redirect', 'http_error', 'permission_lost', 'record_unreachable', 'event_gone', 'webhook_stopped')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, delivery_id, number),
  FOREIGN KEY (tenant_id, delivery_id) REFERENCES connect.webhook_delivery (tenant_id, id)
    ON DELETE CASCADE
);
SELECT app.enable_tenant_rls('connect.webhook_attempt');
SELECT app.deny_command('connect.webhook_attempt', 'UPDATE');
SELECT app.deny_command('connect.webhook_attempt', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON connect.webhook_attempt
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT ON connect.webhook_attempt TO app_api;
GRANT SELECT, INSERT (tenant_id, delivery_id, number, http_status, duration_ms, code)
   ON connect.webhook_attempt TO app_worker;
