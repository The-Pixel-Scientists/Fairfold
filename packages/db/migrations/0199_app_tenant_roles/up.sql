-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0199, up: roles each funder defines for itself (issue 90).
--
-- Fairfold ships its roles as bundles of permissions in
-- packages/domain/src/platform/roles.ts, and a membership or invitation
-- holds role keys. A funder may now change which permissions a shipped role
-- gives, by keeping a row here under that role's key, and may add roles of
-- its own, whose keys start with custom_. Taking a shipped role's row away
-- puts its shipped permissions back. The administrator role and the
-- applicant role are never changed here, so a funder cannot lock itself
-- out of its own settings and an applicant never gains a staff permission.
--
-- The application checks each permission against the list in the domain
-- package; the database keeps the shape. A role of the funder's own can be
-- held only once its row exists, and its row cannot be taken away while a
-- member or a pending invitation holds it. Names of shipped roles stay in
-- the funder's wording (migration 0190); a role of its own keeps its name
-- here.

CREATE TABLE app.tenant_role (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL
    CONSTRAINT tenant_role_key_format CHECK (key ~ '^[a-z][a-z0-9_]{0,47}$')
    CONSTRAINT tenant_role_key_not_fixed CHECK (key NOT IN ('tenant_admin', 'data_protection_lead', 'applicant')),
  name text
    CONSTRAINT tenant_role_name_length CHECK (char_length(name) BETWEEN 1 AND 60)
    CONSTRAINT tenant_role_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  description text NOT NULL DEFAULT ''
    CONSTRAINT tenant_role_description_length CHECK (char_length(description) <= 200)
    CONSTRAINT tenant_role_description_text CHECK (description !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  permissions text[] NOT NULL
    CONSTRAINT tenant_role_permissions_shape CHECK (
      array_ndims(permissions) IS DISTINCT FROM 2
      AND array_to_string(permissions, ',') ~ '^([a-z]+\.[a-z_]+\.[a-z_]+(,[a-z]+\.[a-z_]+\.[a-z_]+)*)?$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT tenant_role_key_once UNIQUE (tenant_id, key),
  -- A role of the funder's own has a name; a shipped role's name is wording.
  CONSTRAINT tenant_role_named CHECK ((key LIKE 'custom\_%') = (name IS NOT NULL)),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('app.tenant_role');
CREATE TRIGGER set_updated_at BEFORE UPDATE ON app.tenant_role
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, key, name, description, permissions, created_by, updated_by),
      UPDATE (name, description, permissions, updated_by)
   ON app.tenant_role TO app_api;
-- The jobs that check a member's permissions when they run, and the
-- invitations the worker writes, read the roles too.
GRANT SELECT (tenant_id, id, key, permissions) ON app.tenant_role TO app_worker;

-- Whether every key is a shipped role in `shipped` or has the shape of a
-- funder's own role. The checks below name the shipped keys, as before.
CREATE FUNCTION app.known_role_keys(roles text[], shipped text[])
  RETURNS boolean
  LANGUAGE sql
  IMMUTABLE
  PARALLEL SAFE
  SET search_path = pg_catalog, pg_temp
RETURN roles <@ shipped
  OR pg_catalog.array_to_string(roles, ',') ~ ('^((' || pg_catalog.array_to_string(shipped, '|')
       || '|custom_[a-z0-9_]{1,40}),)*(' || pg_catalog.array_to_string(shipped, '|')
       || '|custom_[a-z0-9_]{1,40})$');

-- A check calls it on every write to a membership or invitation, so each
-- role that writes one may run it.
GRANT EXECUTE ON FUNCTION app.known_role_keys(text[], text[])
   TO app_api, app_worker, owner_app_reapply_erasure_ledger;

ALTER TABLE app.membership DROP CONSTRAINT membership_roles_check;
ALTER TABLE app.membership ADD CONSTRAINT membership_roles_check CHECK (
  array_ndims(roles) = 1 AND cardinality(roles) > 0
  AND app.known_role_keys(roles,
        ARRAY['tenant_admin', 'programme_manager', 'reviewer', 'due_diligence_officer',
              'data_protection_lead', 'analyst', 'payments_preparer',
              'payments_approver', 'payments_releaser', 'applicant']));

ALTER TABLE app.invitation DROP CONSTRAINT invitation_roles_check;
ALTER TABLE app.invitation ADD CONSTRAINT invitation_roles_check CHECK (
  array_ndims(roles) = 1 AND cardinality(roles) > 0
  AND app.known_role_keys(roles,
        ARRAY['tenant_admin', 'programme_manager', 'reviewer', 'due_diligence_officer',
              'data_protection_lead', 'analyst', 'payments_preparer',
              'payments_approver', 'payments_releaser']));

-- A key of the funder's own names a role the funder has. Read with the
-- caller's rights, in the row's own tenant.
CREATE FUNCTION app.check_custom_roles()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  missing text;
BEGIN
  SELECT r.key INTO missing
    FROM pg_catalog.unnest(NEW.roles) AS r(key)
   WHERE r.key LIKE 'custom\_%'
     AND NOT EXISTS (SELECT FROM app.tenant_role t
                      WHERE t.tenant_id = NEW.tenant_id AND t.key = r.key)
   LIMIT 1;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'The role % is not one of this funder''s roles.', missing
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_custom_roles BEFORE INSERT OR UPDATE OF roles ON app.membership
  FOR EACH ROW EXECUTE FUNCTION app.check_custom_roles();
CREATE TRIGGER check_custom_roles BEFORE INSERT OR UPDATE OF roles ON app.invitation
  FOR EACH ROW EXECUTE FUNCTION app.check_custom_roles();

-- A role of the funder's own is taken away only once nobody holds it: no
-- member who has not been removed, and no pending invitation.
CREATE FUNCTION app.keep_held_role()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.key LIKE 'custom\_%' AND (
       EXISTS (SELECT FROM app.membership m
                WHERE m.tenant_id = OLD.tenant_id AND m.status <> 'removed'
                  AND OLD.key = ANY (m.roles))
       OR EXISTS (SELECT FROM app.invitation i
                   WHERE i.tenant_id = OLD.tenant_id AND i.status = 'pending'
                     AND OLD.key = ANY (i.roles))) THEN
    RAISE EXCEPTION 'The role % is still held, so it cannot be removed.', OLD.key
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN OLD;
END
$function$;
CREATE TRIGGER keep_held_role BEFORE DELETE ON app.tenant_role
  FOR EACH ROW EXECUTE FUNCTION app.keep_held_role();
