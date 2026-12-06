-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0183, up: the connect schema's API clients (ADR 0044): a client,
-- its secrets and its access tokens. Lists and caps copy the contracts in
-- modules/connect/src/contracts; test/connect/contracts.test.ts reads them
-- back.
--
-- A secret or a token is kept only as its SHA-256 hash, never its value.
-- The database sets every time and every expiry: a secret lasts 365 days
-- and a token 15 minutes, whatever the caller supplies. A revoked client
-- stays revoked and changes no more, and nothing new is issued for it.
--
-- No table names a party: a client is a program, and the member who made
-- it is named by membership id alone. Every table is a tenant table under
-- app.enable_tenant_rls(), with column grants. The migration writes no
-- audit event, and no trigger does: the server writes them with the actor
-- from the session (rules 4 and 6).

CREATE SCHEMA connect AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA connect FROM PUBLIC;
GRANT USAGE ON SCHEMA connect TO app_api, app_worker;

-- revoked_at takes the database's time and, once set, stays; a revoked
-- client changes no more, except that the trigger lets the same statement
-- that revokes it through.
CREATE FUNCTION connect.keep_api_client()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'A revoked API client never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.revoked_at IS NOT NULL THEN
    NEW.revoked_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

-- What a client may read is a list from the permissions the catalogue marks
-- for clients (clientPermissions in packages/domain/src/platform/access.ts).
-- A permission joins the list here in the migration that marks it there.
CREATE TABLE connect.api_client (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100)
    CONSTRAINT api_client_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  permissions text[] NOT NULL
    CONSTRAINT api_client_permissions_check CHECK (
      array_ndims(permissions) = 1 AND cardinality(permissions) BETWEEN 1 AND 20
      AND permissions <@ ARRAY['party.records.read', 'grants.applications.read',
        'grants.data.export', 'crm.records.read', 'impact.frameworks.read']),
  ceiling text NOT NULL DEFAULT 'internal' CHECK (ceiling IN ('internal', 'personal')),
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX api_client_name_unique ON connect.api_client (tenant_id, lower(name))
  WHERE revoked_at IS NULL;
SELECT app.enable_tenant_rls('connect.api_client');
SELECT app.deny_command('connect.api_client', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON connect.api_client
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON connect.api_client
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER keep_api_client BEFORE UPDATE ON connect.api_client
  FOR EACH ROW EXECUTE FUNCTION connect.keep_api_client();
GRANT SELECT, INSERT (tenant_id, name, permissions, ceiling, created_by, updated_by),
      UPDATE (name, permissions, ceiling, last_used_at, revoked_at, updated_by)
   ON connect.api_client TO app_api;
-- The worker reads what a client may read before each webhook delivery.
GRANT SELECT (tenant_id, id, permissions, ceiling, revoked_at) ON connect.api_client
   TO app_worker;

-- Nothing is issued for a revoked client. The row names its client in
-- client_id. Reads the client as the caller, and locks it against a
-- concurrent revocation. A client the caller cannot see is left to the
-- foreign key and the tenant policy to refuse.
CREATE FUNCTION connect.refuse_revoked_client()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  revoked timestamptz;
BEGIN
  SELECT c.revoked_at INTO revoked
    FROM connect.api_client c
   WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.client_id
     FOR SHARE;
  IF revoked IS NOT NULL THEN
    RAISE EXCEPTION 'Nothing is issued for a revoked API client.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

-- A secret lasts 365 days from the database's clock, and a client has at
-- most 2 in use, so a new one can be put in place before the old one is
-- revoked. The lock on the client's row makes two inserts for one client
-- take turns, so the count holds.
CREATE FUNCTION connect.set_secret_times()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM 1 FROM connect.api_client c
    WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.client_id
      FOR UPDATE;
  IF (SELECT pg_catalog.count(*) FROM connect.api_client_secret s
       WHERE s.tenant_id = NEW.tenant_id AND s.client_id = NEW.client_id
         AND s.revoked_at IS NULL AND s.expires_at > pg_catalog.now()) >= 2 THEN
    RAISE EXCEPTION 'An API client has at most 2 secrets in use.'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.created_at := pg_catalog.now();
  NEW.expires_at := pg_catalog.now() + interval '365 days';
  NEW.revoked_at := NULL;
  RETURN NEW;
END
$function$;

-- A revoked secret stays revoked, at the database's time.
CREATE FUNCTION connect.keep_secret_revoked()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    NEW.revoked_at := OLD.revoked_at;
  ELSIF NEW.revoked_at IS NOT NULL THEN
    NEW.revoked_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

CREATE TABLE connect.api_client_secret (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL,
  secret_hash bytea NOT NULL CHECK (octet_length(secret_hash) = 32),
  -- The trigger sets it, whatever the default.
  expires_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, secret_hash),
  FOREIGN KEY (tenant_id, client_id) REFERENCES connect.api_client (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX api_client_secret_client ON connect.api_client_secret (tenant_id, client_id);
SELECT app.enable_tenant_rls('connect.api_client_secret');
SELECT app.deny_command('connect.api_client_secret', 'DELETE');
CREATE TRIGGER refuse_revoked_client BEFORE INSERT ON connect.api_client_secret
  FOR EACH ROW EXECUTE FUNCTION connect.refuse_revoked_client();
CREATE TRIGGER set_secret_times BEFORE INSERT ON connect.api_client_secret
  FOR EACH ROW EXECUTE FUNCTION connect.set_secret_times();
CREATE TRIGGER keep_secret_revoked BEFORE UPDATE ON connect.api_client_secret
  FOR EACH ROW EXECUTE FUNCTION connect.keep_secret_revoked();
GRANT SELECT, INSERT (tenant_id, client_id, secret_hash, created_by), UPDATE (revoked_at)
   ON connect.api_client_secret TO app_api;

-- A token lasts 15 minutes from the database's clock, whatever the caller
-- supplies.
CREATE FUNCTION connect.set_token_times()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  NEW.created_at := pg_catalog.now();
  NEW.expires_at := pg_catalog.now() + interval '15 minutes';
  RETURN NEW;
END
$function$;

-- An access token: opaque, kept as its hash, and good only while its client
-- is not revoked, which the server reads with it. A token is never updated.
-- app_api deletes only expired rows, when it issues the client's next one.
CREATE TABLE connect.api_token (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL,
  token_hash bytea NOT NULL CHECK (octet_length(token_hash) = 32),
  -- The trigger sets it, whatever the default.
  expires_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, token_hash),
  FOREIGN KEY (tenant_id, client_id) REFERENCES connect.api_client (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX api_token_client ON connect.api_token (tenant_id, client_id, expires_at);
SELECT app.enable_tenant_rls('connect.api_token');
SELECT app.deny_command('connect.api_token', 'UPDATE');
CREATE POLICY api_token_delete_expired ON connect.api_token AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker USING (expires_at < now());
CREATE TRIGGER refuse_revoked_client BEFORE INSERT ON connect.api_token
  FOR EACH ROW EXECUTE FUNCTION connect.refuse_revoked_client();
CREATE TRIGGER set_token_times BEFORE INSERT ON connect.api_token
  FOR EACH ROW EXECUTE FUNCTION connect.set_token_times();
GRANT SELECT, DELETE, INSERT (tenant_id, client_id, token_hash) ON connect.api_token TO app_api;
-- The worker's daily sweep removes the tokens that have run out.
GRANT SELECT (tenant_id, id, expires_at), DELETE ON connect.api_token TO app_worker;
