-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0194, up: agent access through MCP (ADR 0048, ADR 0056). The
-- tenant's switch and its enabled tools, the agent clients an administrator
-- registers, the connections members authorise, their codes and tokens,
-- and the record of each tool call. The audit log gains the connection an
-- event was made through.
--
-- A code or a token is kept only as its SHA-256 hash. The database sets
-- every time and every expiry, whatever the caller supplies: a code lasts
-- 60 seconds, an access token 15 minutes, a refresh token 30 days and a
-- connection 90 days. A revoked connection stays revoked, and nothing is
-- issued for one that is revoked or has run out.
--
-- A connection names its member by membership id alone, as every other
-- table names an actor. No table names a party. Every table is a tenant
-- table under app.enable_tenant_rls(), with column grants. The migration
-- writes no audit event, and no trigger does: the server writes them with
-- the actor from the session (rules 4 and 6).

-- The tenant's switch (control 1): no row, or enabled false, is off.
CREATE TABLE connect.agent_settings (
  tenant_id uuid NOT NULL UNIQUE REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('connect.agent_settings');
SELECT app.deny_command('connect.agent_settings', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON connect.agent_settings
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON connect.agent_settings
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, INSERT (tenant_id, enabled, updated_by), UPDATE (enabled, updated_by)
   ON connect.agent_settings TO app_api;

-- A tool an administrator has enabled for the tenant: a row is on, no row
-- is off. The name is a tool's in the server's catalogue, which the server
-- checks; a name it no longer knows is simply never offered. personal says
-- the administrator lets the tool carry personal data, where a member
-- grants that too (control 4).
CREATE TABLE connect.agent_tool (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tool text NOT NULL CHECK (tool ~ '^[a-z][a-z0-9_]{2,99}$'),
  personal boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, tool),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('connect.agent_tool');
CREATE TRIGGER set_created_at BEFORE INSERT ON connect.agent_tool
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON connect.agent_tool
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE, INSERT (tenant_id, tool, personal, updated_by), UPDATE (personal, updated_by)
   ON connect.agent_tool TO app_api;

-- removed_at takes the database's time and, once set, stays; a removed
-- client changes no more.
CREATE FUNCTION connect.keep_agent_client()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'A removed agent client never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.removed_at IS NOT NULL THEN
    NEW.removed_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

-- An agent client the tenant allows (control 2): its name and the redirect
-- addresses a code may be sent to, which must match exactly. It is a
-- public client: it has no secret, and PKCE protects the code.
CREATE TABLE connect.agent_client (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100)
    CONSTRAINT agent_client_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  redirect_uris text[] NOT NULL
    CONSTRAINT agent_client_redirect_uris_check CHECK (
      array_ndims(redirect_uris) = 1 AND cardinality(redirect_uris) BETWEEN 1 AND 5
      AND char_length(array_to_string(redirect_uris, '')) <= 2000
      AND array_position(redirect_uris, NULL) IS NULL),
  removed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX agent_client_name_unique ON connect.agent_client (tenant_id, lower(name))
  WHERE removed_at IS NULL;
SELECT app.enable_tenant_rls('connect.agent_client');
SELECT app.deny_command('connect.agent_client', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON connect.agent_client
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON connect.agent_client
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER keep_agent_client BEFORE UPDATE ON connect.agent_client
  FOR EACH ROW EXECUTE FUNCTION connect.keep_agent_client();
GRANT SELECT, INSERT (tenant_id, name, redirect_uris, created_by, updated_by),
      UPDATE (name, redirect_uris, removed_at, updated_by)
   ON connect.agent_client TO app_api;

-- A connection starts now and runs out 90 days later, by the database's
-- clock, for a client that has not been removed.
CREATE FUNCTION connect.set_connection_times()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  removed timestamptz;
BEGIN
  SELECT c.removed_at INTO removed
    FROM connect.agent_client c
   WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.agent_client_id
     FOR SHARE;
  IF removed IS NOT NULL THEN
    RAISE EXCEPTION 'No connection is made for a removed agent client.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  NEW.created_at := pg_catalog.now();
  NEW.expires_at := pg_catalog.now() + interval '90 days';
  NEW.last_used_at := NULL;
  NEW.revoked_at := NULL;
  NEW.revoke_reason := NULL;
  RETURN NEW;
END
$function$;

-- Only its last use and its revocation ever change, and a revoked
-- connection changes no more. revoked_at takes the database's time.
CREATE FUNCTION connect.keep_connection()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'A revoked connection never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.revoked_at IS NOT NULL THEN
    NEW.revoked_at := pg_catalog.now();
  END IF;
  IF NEW.last_used_at IS DISTINCT FROM OLD.last_used_at THEN
    NEW.last_used_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

-- A connection (control 2): one member's grant to one agent client, of the
-- tools named and no more, up to a ceiling. It acts for that member and
-- has no identity of its own.
CREATE TABLE connect.agent_connection (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_client_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  tools text[] NOT NULL
    CONSTRAINT agent_connection_tools_check CHECK (
      array_ndims(tools) = 1 AND cardinality(tools) BETWEEN 1 AND 50
      AND array_position(tools, NULL) IS NULL
      AND char_length(array_to_string(tools, '')) <= 5000),
  ceiling text NOT NULL DEFAULT 'internal' CHECK (ceiling IN ('internal', 'personal')),
  last_used_at timestamptz,
  -- The trigger sets both, whatever the defaults.
  expires_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoke_reason text CHECK (revoke_reason IN ('by_member', 'by_administrator', 'access_lost',
    'token_reused', 'code_reused', 'client_removed')),
  CONSTRAINT agent_connection_revoked_whole CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, agent_client_id) REFERENCES connect.agent_client (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX agent_connection_member ON connect.agent_connection (tenant_id, membership_id);
CREATE INDEX agent_connection_client ON connect.agent_connection (tenant_id, agent_client_id);
SELECT app.enable_tenant_rls('connect.agent_connection');
SELECT app.deny_command('connect.agent_connection', 'DELETE');
CREATE TRIGGER set_connection_times BEFORE INSERT ON connect.agent_connection
  FOR EACH ROW EXECUTE FUNCTION connect.set_connection_times();
CREATE TRIGGER keep_connection BEFORE UPDATE ON connect.agent_connection
  FOR EACH ROW EXECUTE FUNCTION connect.keep_connection();
GRANT SELECT, INSERT (tenant_id, agent_client_id, membership_id, tools, ceiling),
      UPDATE (last_used_at, revoked_at, revoke_reason)
   ON connect.agent_connection TO app_api;

-- Nothing is issued for a connection that is revoked or has run out. The
-- row names its connection in connection_id. Reads the connection as the
-- caller, and locks it against a concurrent revocation.
CREATE FUNCTION connect.refuse_dead_connection()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  found connect.agent_connection%ROWTYPE;
BEGIN
  SELECT * INTO found
    FROM connect.agent_connection c
   WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.connection_id
     FOR SHARE;
  IF found.revoked_at IS NOT NULL OR found.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'Nothing is issued for a connection that is revoked or has run out.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

-- A code lasts 60 seconds from the database's clock.
CREATE FUNCTION connect.set_code_times()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  NEW.created_at := pg_catalog.now();
  NEW.expires_at := pg_catalog.now() + interval '60 seconds';
  NEW.used_at := NULL;
  RETURN NEW;
END
$function$;

-- used_at is set once, at the database's time, and nothing else changes.
CREATE FUNCTION connect.keep_used()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'A code or a token is used once.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.used_at IS NOT NULL THEN
    NEW.used_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

-- An authorisation code (OAuth 2.1 with PKCE): kept as its hash, with the
-- S256 challenge and the redirect address of the request that made it,
-- which the token request must match. Used once.
CREATE TABLE connect.agent_code (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL,
  code_hash bytea NOT NULL CHECK (octet_length(code_hash) = 32),
  challenge text NOT NULL CHECK (challenge ~ '^[A-Za-z0-9_-]{43}$'),
  redirect_uri text NOT NULL CHECK (char_length(redirect_uri) BETWEEN 1 AND 500),
  used_at timestamptz,
  -- The trigger sets both, whatever the defaults.
  expires_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code_hash),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES connect.agent_connection (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX agent_code_connection ON connect.agent_code (tenant_id, connection_id);
SELECT app.enable_tenant_rls('connect.agent_code');
CREATE POLICY agent_code_delete_expired ON connect.agent_code AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker USING (expires_at < now());
CREATE TRIGGER refuse_dead_connection BEFORE INSERT ON connect.agent_code
  FOR EACH ROW EXECUTE FUNCTION connect.refuse_dead_connection();
CREATE TRIGGER set_code_times BEFORE INSERT ON connect.agent_code
  FOR EACH ROW EXECUTE FUNCTION connect.set_code_times();
CREATE TRIGGER keep_used BEFORE UPDATE ON connect.agent_code
  FOR EACH ROW EXECUTE FUNCTION connect.keep_used();
GRANT SELECT, INSERT (tenant_id, connection_id, code_hash, challenge, redirect_uri),
      UPDATE (used_at)
   ON connect.agent_code TO app_api;
-- The worker's daily sweep removes the codes that have run out.
GRANT SELECT (tenant_id, id, expires_at), DELETE ON connect.agent_code TO app_worker;

-- An access token lasts 15 minutes and a refresh token 30 days, from the
-- database's clock.
CREATE FUNCTION connect.set_agent_token_times()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  NEW.created_at := pg_catalog.now();
  NEW.expires_at := pg_catalog.now()
    + CASE NEW.kind WHEN 'refresh' THEN interval '30 days' ELSE interval '15 minutes' END;
  NEW.used_at := NULL;
  RETURN NEW;
END
$function$;

-- A connection's tokens, kept as hashes. A refresh token is used once: the
-- row stays, marked used, until it runs out, so that a second use is seen
-- and revokes the connection.
CREATE TABLE connect.agent_token (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('access', 'refresh')),
  token_hash bytea NOT NULL CHECK (octet_length(token_hash) = 32),
  used_at timestamptz,
  CONSTRAINT agent_token_used_refresh CHECK (used_at IS NULL OR kind = 'refresh'),
  -- The trigger sets both, whatever the defaults.
  expires_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, token_hash),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES connect.agent_connection (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX agent_token_connection ON connect.agent_token (tenant_id, connection_id, expires_at);
SELECT app.enable_tenant_rls('connect.agent_token');
CREATE POLICY agent_token_delete_expired ON connect.agent_token AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker USING (expires_at < now());
CREATE TRIGGER refuse_dead_connection BEFORE INSERT ON connect.agent_token
  FOR EACH ROW EXECUTE FUNCTION connect.refuse_dead_connection();
CREATE TRIGGER set_agent_token_times BEFORE INSERT ON connect.agent_token
  FOR EACH ROW EXECUTE FUNCTION connect.set_agent_token_times();
CREATE TRIGGER keep_used BEFORE UPDATE ON connect.agent_token
  FOR EACH ROW EXECUTE FUNCTION connect.keep_used();
GRANT SELECT, INSERT (tenant_id, connection_id, kind, token_hash), UPDATE (used_at)
   ON connect.agent_token TO app_api;
GRANT SELECT (tenant_id, id, expires_at), DELETE ON connect.agent_token TO app_worker;

-- One row for each tool call (control 5): the connection, the tool, the
-- status the wrapped route answered, and the ids of the records it gave.
-- Ids and codes only: never an argument, a prompt or a result. It is added
-- to and never changed.
CREATE TABLE connect.agent_call (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL,
  tool text NOT NULL CHECK (tool ~ '^[a-z][a-z0-9_]{2,99}$'),
  status smallint NOT NULL CHECK (status BETWEEN 100 AND 599),
  record_ids uuid[] NOT NULL DEFAULT '{}'
    CONSTRAINT agent_call_record_ids_check CHECK (
      cardinality(record_ids) <= 50 AND array_position(record_ids, NULL) IS NULL),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES connect.agent_connection (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX agent_call_connection ON connect.agent_call (tenant_id, connection_id, created_at DESC);
SELECT app.enable_tenant_rls('connect.agent_call');
SELECT app.deny_command('connect.agent_call', 'UPDATE');
SELECT app.deny_command('connect.agent_call', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON connect.agent_call
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, INSERT (tenant_id, connection_id, tool, status, record_ids)
   ON connect.agent_call TO app_api;

-- The connection a member's event was made through, beside the member (ADR
-- 0048, control 5). Only a member's event has one.
ALTER TABLE app.audit_event ADD COLUMN connection_id uuid;

ALTER TABLE app.audit_event ADD CONSTRAINT audit_event_connection
  CHECK (connection_id IS NULL OR actor_kind = 'user') NOT VALID;
ALTER TABLE app.audit_event VALIDATE CONSTRAINT audit_event_connection;

CREATE INDEX audit_event_connection ON app.audit_event (tenant_id, connection_id)
  WHERE connection_id IS NOT NULL;

GRANT INSERT (connection_id) ON app.audit_event TO app_api;

-- A connection ends when its member loses access (ADR 0048, control 2). The
-- auth module answers that at each call from its own event log: the few
-- events that end access, by account and time.
CREATE INDEX audit_event_access_lost ON auth.audit_event (user_id, occurred_at)
  WHERE code IN ('sessions_revoked', 'password_reset_completed', 'mfa_removed');
