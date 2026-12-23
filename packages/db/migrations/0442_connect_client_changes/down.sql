-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0442, down: an API client only reads again. A client loses the
-- permissions to change, and one left with nothing it may read keeps the
-- first of the reading permissions but is revoked. Clients' idempotency keys
-- go, which last a day. Who approved a client's changes is lost from its
-- audit events and its record, and which client changed a party's value is
-- lost from the value history. To keep them, restore the backup taken before
-- the rollback (ADR 0003). Stop the API first.

ALTER TABLE party.value_history DROP COLUMN client_id;

REVOKE INSERT (origin_membership_id) ON app.audit_event FROM app_api;
ALTER TABLE app.audit_event DROP CONSTRAINT audit_event_origin;
ALTER TABLE app.audit_event NO FORCE ROW LEVEL SECURITY;
UPDATE app.audit_event SET origin_membership_id = NULL
 WHERE client_id IS NOT NULL AND origin_membership_id IS NOT NULL;
ALTER TABLE app.audit_event FORCE ROW LEVEL SECURITY;
ALTER TABLE app.audit_event ADD CONSTRAINT audit_event_job_origin
  CHECK (origin_membership_id IS NULL OR job_id IS NOT NULL);

ALTER TABLE app.idempotency_key NO FORCE ROW LEVEL SECURITY;
DELETE FROM app.idempotency_key WHERE client_id IS NOT NULL;
ALTER TABLE app.idempotency_key FORCE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION app.keep_idempotency_key()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW IS DISTINCT FROM OLD AND NOT (
       OLD.state = 'in_progress' AND NEW.state = 'completed'
       AND (NEW.tenant_id, NEW.id, NEW.membership_id, NEW.route_id, NEW.key, NEW.request_hash,
            NEW.created_at, NEW.expires_at)
           IS NOT DISTINCT FROM
           (OLD.tenant_id, OLD.id, OLD.membership_id, OLD.route_id, OLD.key, OLD.request_hash,
            OLD.created_at, OLD.expires_at)) THEN
    RAISE EXCEPTION 'Idempotency key % only changes from in progress to completed.', OLD.id
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE INSERT (client_id) ON app.idempotency_key FROM app_api;
ALTER TABLE app.idempotency_key
  DROP CONSTRAINT idempotency_key_owner,
  DROP CONSTRAINT idempotency_key_client_unique,
  DROP CONSTRAINT idempotency_key_route_id_check,
  DROP COLUMN client_id,
  ALTER COLUMN membership_id SET NOT NULL,
  ADD CONSTRAINT idempotency_key_route_id_check CHECK (
    char_length(route_id) <= 200
    AND route_id ~ '^POST /(console|portal)(/([a-z0-9]+([-.][a-z0-9]+)*|:[a-z][A-Za-z0-9]*))+$');

REVOKE SELECT (name) ON connect.api_client FROM app_worker;
REVOKE INSERT (changes_approved_by), UPDATE (changes_approved_by)
    ON connect.api_client FROM app_api;
DROP TRIGGER set_changes_approved_at ON connect.api_client;
DROP FUNCTION connect.set_changes_approved_at();
ALTER TABLE connect.api_client
  DROP CONSTRAINT api_client_changes_approved,
  DROP CONSTRAINT api_client_permissions_check,
  DROP COLUMN changes_approved_by,
  DROP COLUMN changes_approved_at;
-- A revoked client never changes, so the guard stands aside for this.
ALTER TABLE connect.api_client DISABLE TRIGGER keep_api_client;
ALTER TABLE connect.api_client NO FORCE ROW LEVEL SECURITY;
WITH kept AS (
  SELECT c.id,
         ARRAY(SELECT p FROM unnest(c.permissions) AS p
                WHERE p = ANY (ARRAY['party.records.read', 'grants.applications.read',
                  'grants.data.export', 'crm.records.read', 'impact.frameworks.read'])) AS reads
    FROM connect.api_client c
)
UPDATE connect.api_client c
   SET permissions = CASE WHEN cardinality(kept.reads) = 0 THEN ARRAY['party.records.read']
                          ELSE kept.reads END,
       revoked_at = CASE WHEN cardinality(kept.reads) = 0 THEN coalesce(c.revoked_at, now())
                         ELSE c.revoked_at END
  FROM kept
 WHERE kept.id = c.id AND kept.reads IS DISTINCT FROM c.permissions;
ALTER TABLE connect.api_client FORCE ROW LEVEL SECURITY;
ALTER TABLE connect.api_client ENABLE TRIGGER keep_api_client;
ALTER TABLE connect.api_client ADD CONSTRAINT api_client_permissions_check CHECK (
  array_ndims(permissions) = 1 AND cardinality(permissions) BETWEEN 1 AND 20
  AND permissions <@ ARRAY['party.records.read', 'grants.applications.read',
    'grants.data.export', 'crm.records.read', 'impact.frameworks.read']);
