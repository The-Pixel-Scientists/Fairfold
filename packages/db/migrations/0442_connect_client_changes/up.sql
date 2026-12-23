-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0442, up: changes made by an API client (ADR 0044, ADR 0066,
-- issue #385).
--
-- 1. A client may hold the permissions the catalogue marks for changes.
--    Holding one needs the member who approved it, and the time.
-- 2. An idempotency key may be a client's, on a POST, PUT or PATCH.
-- 3. A client's audit event names the member who approved its changes.
-- 4. A party's value history names the client a change came from.

-- 1. The client. The lists copy clientPermissions, and clientChangePermissions
-- for those that change records, from packages/domain.
ALTER TABLE connect.api_client DROP CONSTRAINT api_client_permissions_check;
ALTER TABLE connect.api_client ADD CONSTRAINT api_client_permissions_check CHECK (
  array_ndims(permissions) = 1 AND cardinality(permissions) BETWEEN 1 AND 20
  AND permissions <@ ARRAY['party.records.read', 'grants.applications.read',
    'grants.data.export', 'crm.records.read', 'impact.frameworks.read', 'engage.mailings.read',
    'party.records.manage', 'crm.records.manage', 'crm.lists.manage', 'impact.results.manage',
    'engage.events.manage']);

ALTER TABLE connect.api_client
  ADD COLUMN changes_approved_by uuid,
  ADD COLUMN changes_approved_at timestamptz,
  ADD CONSTRAINT api_client_changes_approved_by_fkey
    FOREIGN KEY (tenant_id, changes_approved_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  ADD CONSTRAINT api_client_changes_approved CHECK (
    (permissions && ARRAY['party.records.manage', 'crm.records.manage', 'crm.lists.manage',
      'impact.results.manage', 'engage.events.manage'])
    = (changes_approved_by IS NOT NULL)
    AND (changes_approved_by IS NULL) = (changes_approved_at IS NULL));

-- The time is the database's. It moves with every write that names the
-- approver, and goes when the client no longer changes anything.
CREATE FUNCTION connect.set_changes_approved_at()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.changes_approved_by IS NULL THEN
    NEW.changes_approved_at := NULL;
  ELSE
    NEW.changes_approved_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER set_changes_approved_at
  BEFORE INSERT OR UPDATE OF changes_approved_by ON connect.api_client
  FOR EACH ROW EXECUTE FUNCTION connect.set_changes_approved_at();
GRANT INSERT (changes_approved_by), UPDATE (changes_approved_by) ON connect.api_client TO app_api;
-- An export of the audit log names the client behind an event.
GRANT SELECT (name) ON connect.api_client TO app_worker;

-- 2. The key belongs to a member or to a client, never both. A client sends
-- one with every change, so its keys cover PUT and PATCH routes too. There
-- is no foreign key to the client: the platform's tables do not depend on a
-- tool's, and a key is gone in a day.
ALTER TABLE app.idempotency_key
  ALTER COLUMN membership_id DROP NOT NULL,
  ADD COLUMN client_id uuid,
  ADD CONSTRAINT idempotency_key_owner CHECK (num_nonnulls(membership_id, client_id) = 1),
  ADD CONSTRAINT idempotency_key_client_unique UNIQUE (tenant_id, client_id, route_id, key),
  DROP CONSTRAINT idempotency_key_route_id_check,
  ADD CONSTRAINT idempotency_key_route_id_check CHECK (
    char_length(route_id) <= 200
    AND CASE WHEN client_id IS NULL
      THEN route_id ~ '^POST /(console|portal)(/([a-z0-9]+([-.][a-z0-9]+)*|:[a-z][A-Za-z0-9]*))+$'
      ELSE route_id ~ '^(POST|PUT|PATCH) /console(/([a-z0-9]+([-.][a-z0-9]+)*|:[a-z][A-Za-z0-9]*))+$'
    END);
GRANT INSERT (client_id) ON app.idempotency_key TO app_api;

CREATE OR REPLACE FUNCTION app.keep_idempotency_key()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW IS DISTINCT FROM OLD AND NOT (
       OLD.state = 'in_progress' AND NEW.state = 'completed'
       AND (NEW.tenant_id, NEW.id, NEW.membership_id, NEW.client_id, NEW.route_id, NEW.key,
            NEW.request_hash, NEW.created_at, NEW.expires_at)
           IS NOT DISTINCT FROM
           (OLD.tenant_id, OLD.id, OLD.membership_id, OLD.client_id, OLD.route_id, OLD.key,
            OLD.request_hash, OLD.created_at, OLD.expires_at)) THEN
    RAISE EXCEPTION 'Idempotency key % only changes from in progress to completed.', OLD.id
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

-- 3. origin_membership_id already names the member whose request caused a
-- job. For a client's event it names the member who approved the client's
-- changes. app_api may not name a job, so it can only use the column so.
ALTER TABLE app.audit_event DROP CONSTRAINT audit_event_job_origin;
ALTER TABLE app.audit_event ADD CONSTRAINT audit_event_origin
  CHECK (origin_membership_id IS NULL OR job_id IS NOT NULL OR client_id IS NOT NULL) NOT VALID;
ALTER TABLE app.audit_event VALIDATE CONSTRAINT audit_event_origin;
GRANT INSERT (origin_membership_id) ON app.audit_event TO app_api;

-- 4. changed_by keeps the member who answers for the change, who for a
-- client is the one who approved it. client_id says a program made it. The
-- default reads the transaction's own setting, which the policy sets for a
-- verified client, and no role may write the column.
ALTER TABLE party.value_history ADD COLUMN client_id uuid;
ALTER TABLE party.value_history ALTER COLUMN client_id
  SET DEFAULT nullif(current_setting('app.api_client_id', true), '')::uuid;
-- A subject access export holds every column of the history (migration 0044).
GRANT SELECT (client_id) ON party.value_history TO app_worker;
