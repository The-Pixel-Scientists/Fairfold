-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0431, up: what migration 0099 left to a later one (ADR 0037, as
-- ADR 0081 builds it).
--
-- - app.enable_reach_rls(): the restrictive policies a table of a
--   restrictable record's children carries, one for each command.
-- - app.audit_event.reach_record_type and reach_record_id: the restrictable
--   record an event is about, so the audit log can leave it out for a reader
--   who cannot open that record now.
-- - app.break_glass_review: what a second member made of a grant.
-- - app.access_alert: one row for each member told that restricted records
--   were reached in an unusual way. The email names nobody.
-- - app.break_glass_reads(): what was read under a grant, for its reviewer.
-- - app.open_break_glass(): the platform's half of opening a grant, which
--   only a module's own open function may call.
--
-- The role lists in app.open_break_glass() copy packages/domain's roles.ts,
-- whose test keeps the two in step: both roles are fixed, so no
-- organisation's own settings move either permission.

-- ---------------------------------------------------------------- policies

-- Put the reach policies on a table whose rows belong to one restrictable
-- record. `reaches` is the module's function of (record id, whether
-- emergency access counts), and `record_column` names the record. Only
-- SELECT counts emergency access, so a grant can never be used to write.
CREATE FUNCTION app.enable_reach_rls(target regclass, reaches regprocedure, record_column text)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  table_name text;
  function_name text;
  roles CONSTANT text := 'app_api, app_worker, app_operator';
BEGIN
  SELECT pg_catalog.format('%I.%I', n.nspname, c.relname) INTO STRICT table_name
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE c.oid = target;
  SELECT pg_catalog.format('%I.%I', n.nspname, p.proname) INTO STRICT function_name
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
   WHERE p.oid = reaches;
  EXECUTE pg_catalog.format(
    'CREATE POLICY reach_select ON %s AS RESTRICTIVE FOR SELECT TO %s USING (%s(%I, true))',
    table_name, roles, function_name, record_column);
  EXECUTE pg_catalog.format(
    'CREATE POLICY reach_insert ON %s AS RESTRICTIVE FOR INSERT TO %s WITH CHECK (%s(%I, false))',
    table_name, roles, function_name, record_column);
  EXECUTE pg_catalog.format(
    'CREATE POLICY reach_update ON %s AS RESTRICTIVE FOR UPDATE TO %s '
      'USING (%s(%I, false)) WITH CHECK (%s(%I, false))',
    table_name, roles, function_name, record_column, function_name, record_column);
  EXECUTE pg_catalog.format(
    'CREATE POLICY reach_delete ON %s AS RESTRICTIVE FOR DELETE TO %s USING (%s(%I, false))',
    table_name, roles, function_name, record_column);
END
$function$;

-- ------------------------------------------------------------------- audit

ALTER TABLE app.audit_event ADD COLUMN reach_record_type text;
ALTER TABLE app.audit_event ADD COLUMN reach_record_id uuid;
ALTER TABLE app.audit_event ADD CONSTRAINT audit_event_reach CHECK (
  (reach_record_type IS NULL) = (reach_record_id IS NULL)
  AND (reach_record_type IS NULL OR reach_record_type ~ '^[a-z]+\.[a-z][a-z_]*$')) NOT VALID;
ALTER TABLE app.audit_event VALIDATE CONSTRAINT audit_event_reach;
CREATE INDEX audit_event_reach ON app.audit_event (tenant_id, reach_record_type, reach_record_id)
  WHERE reach_record_id IS NOT NULL;
GRANT INSERT (reach_record_type, reach_record_id) ON app.audit_event TO app_api, app_worker;

-- ------------------------------------------------------------------ review

-- The database takes the requester from the grant, so a member can never
-- review their own.
CREATE TABLE app.break_glass_review (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  break_glass_id uuid NOT NULL,
  requester_membership_id uuid NOT NULL,
  reviewer_membership_id uuid NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('justified', 'not_justified')),
  reviewed_at timestamptz NOT NULL,
  retain_until timestamptz NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT break_glass_review_once UNIQUE (tenant_id, break_glass_id),
  CONSTRAINT break_glass_review_other CHECK (reviewer_membership_id <> requester_membership_id),
  FOREIGN KEY (tenant_id, break_glass_id) REFERENCES app.break_glass (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, requester_membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, reviewer_membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
ALTER TABLE app.break_glass_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.break_glass_review FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_select ON app.break_glass_review AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (tenant_id = app.current_tenant_id());
CREATE POLICY tenant_insert ON app.break_glass_review AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (tenant_id = app.current_tenant_id());
SELECT app.deny_command('app.break_glass_review', 'UPDATE');
SELECT app.deny_command('app.break_glass_review', 'DELETE');

CREATE FUNCTION app.set_break_glass_review()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  SELECT g.membership_id, GREATEST(g.retain_until, pg_catalog.now())
    INTO NEW.requester_membership_id, NEW.retain_until
    FROM app.break_glass g
   WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.break_glass_id;
  NEW.reviewed_at := pg_catalog.now();
  RETURN NEW;
END
$function$;
CREATE TRIGGER set_break_glass_review BEFORE INSERT ON app.break_glass_review
  FOR EACH ROW EXECUTE FUNCTION app.set_break_glass_review();
GRANT SELECT, INSERT (tenant_id, break_glass_id, reviewer_membership_id, outcome)
   ON app.break_glass_review TO app_api;
GRANT SELECT ON app.break_glass_review TO app_worker;

-- ------------------------------------------------------------------ alerts

CREATE TABLE app.access_alert (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN (
    'opened', 'opened_often', 'not_justified', 'not_reviewed',
    'nobody_reaches', 'handed_on', 'copy_wanted')),
  break_glass_id uuid,
  -- The record an alert with no grant is about. Never shown in the email.
  record_type text CHECK (record_type ~ '^[a-z]+\.[a-z][a-z_]*$'),
  record_id uuid,
  recipient_membership_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT access_alert_about CHECK (
    (break_glass_id IS NULL) = (record_id IS NOT NULL)
    AND (record_type IS NULL) = (record_id IS NULL)),
  FOREIGN KEY (tenant_id, break_glass_id) REFERENCES app.break_glass (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, recipient_membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
-- One of each kind for each grant and member, so a repeated scan adds none.
CREATE UNIQUE INDEX access_alert_grant_once
  ON app.access_alert (tenant_id, break_glass_id, kind, recipient_membership_id)
  WHERE break_glass_id IS NOT NULL;
CREATE INDEX access_alert_record
  ON app.access_alert (tenant_id, record_type, record_id) WHERE record_id IS NOT NULL;
CREATE INDEX access_alert_pending ON app.access_alert (tenant_id, created_at)
  WHERE status = 'pending';
SELECT app.enable_tenant_rls('app.access_alert');
SELECT app.deny_command('app.access_alert', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON app.access_alert
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON app.access_alert
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
-- app_api queues the send for each row a grant wrote, and adds the alerts of
-- a review. The worker writes the daily scan's and marks each one sent.
GRANT SELECT (tenant_id, id, kind, break_glass_id, recipient_membership_id, status, created_at),
      INSERT (tenant_id, kind, break_glass_id, recipient_membership_id)
   ON app.access_alert TO app_api;
GRANT SELECT,
      INSERT (tenant_id, kind, break_glass_id, record_type, record_id, recipient_membership_id),
      UPDATE (status)
   ON app.access_alert TO app_worker;

-- -------------------------------------------------------------- opening one

-- The platform's half of opening a grant: who is asking, whether they may,
-- whether someone else can review it, then the grant, its audit event and
-- its alerts, in the caller's transaction. `also_alert` is the members the
-- module says are named on the record. Never call it from an app role: a
-- module's own open function first checks that the record is restricted.
CREATE FUNCTION app.open_break_glass(
    grant_id uuid, record_type text, record_id uuid, request_id uuid,
    reason_code text, reason_text_ciphertext bytea, subject_party_id uuid, also_alert uuid[])
  RETURNS uuid
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
#variable_conflict use_variable
DECLARE
  grant_tenant CONSTANT uuid := app.current_tenant_id();
  member CONSTANT uuid := app.current_membership_id();
  use_roles CONSTANT text[] := ARRAY['safeguarding_lead'];
  review_roles CONSTANT text[] := ARRAY['tenant_admin', 'safeguarding_lead'];
  account uuid;
  opened integer;
BEGIN
  SELECT m.user_id INTO account
    FROM app.membership m
   WHERE m.tenant_id = grant_tenant AND m.id = member AND m.status = 'active'
     AND m.roles && use_roles;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Emergency access needs an active member whose role allows it.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM FROM auth.session s
   WHERE s.user_id = account AND s.app = 'console' AND s.mfa_state = 'complete'
     AND s.active_tenant_id = grant_tenant AND s.revoked_at IS NULL
     AND s.expires_at > pg_catalog.now()
     AND s.reauthenticated_at > pg_catalog.now() - interval '5 minutes';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Emergency access needs a sign-in confirmed in the last 5 minutes.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM FROM app.membership m
   WHERE m.tenant_id = grant_tenant AND m.id <> member AND m.status = 'active'
     AND m.roles && review_roles;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Emergency access needs another member who can review it.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  INSERT INTO app.break_glass (tenant_id, id, membership_id, record_type, record_id,
                               reason_code, reason_text_ciphertext)
  VALUES (grant_tenant, grant_id, member, record_type, record_id, reason_code,
          reason_text_ciphertext);
  INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, actor_id, action, entity_type,
                               entity_id, changes, subject_party_id,
                               reach_record_type, reach_record_id)
  VALUES (grant_tenant, request_id, 'user', member, 'platform.break_glass.opened',
          'platform.break_glass', grant_id,
          pg_catalog.jsonb_build_object(
            'app.break_glass.record_type', pg_catalog.jsonb_build_object('after', record_type),
            'app.break_glass.record_id', pg_catalog.jsonb_build_object('after', record_id),
            'app.break_glass.reason_code', pg_catalog.jsonb_build_object('after', reason_code)),
          subject_party_id, record_type, record_id);

  INSERT INTO app.access_alert (tenant_id, kind, break_glass_id, recipient_membership_id)
  SELECT grant_tenant, 'opened', grant_id, m.id
    FROM app.membership m
   WHERE m.tenant_id = grant_tenant AND m.status = 'active' AND m.id <> member
     AND (m.roles && review_roles OR m.id = ANY (also_alert));
  -- The third in a day goes to every administrator as well, under its own words.
  SELECT count(*) INTO opened FROM app.break_glass g
   WHERE g.tenant_id = grant_tenant AND g.membership_id = member
     AND g.granted_at > pg_catalog.now() - interval '24 hours';
  IF opened >= 3 THEN
    INSERT INTO app.access_alert (tenant_id, kind, break_glass_id, recipient_membership_id)
    SELECT grant_tenant, 'opened_often', grant_id, m.id
      FROM app.membership m
     WHERE m.tenant_id = grant_tenant AND m.status = 'active' AND m.id <> member
       AND 'tenant_admin' = ANY (m.roles);
  END IF;
  RETURN grant_id;
END
$function$;

GRANT USAGE ON SCHEMA app, auth TO owner_app_open_break_glass;
GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.current_membership_id()
   TO owner_app_open_break_glass;
GRANT SELECT (tenant_id, id, user_id, status, roles) ON app.membership TO owner_app_open_break_glass;
GRANT SELECT (user_id, app, mfa_state, active_tenant_id, revoked_at, expires_at, reauthenticated_at)
   ON auth.session TO owner_app_open_break_glass;
CREATE POLICY open_break_glass_select ON auth.session FOR SELECT
  TO owner_app_open_break_glass USING (active_tenant_id = app.current_tenant_id());
GRANT SELECT (tenant_id, id, membership_id, granted_at),
      INSERT (tenant_id, id, membership_id, record_type, record_id, reason_code,
              reason_text_ciphertext)
   ON app.break_glass TO owner_app_open_break_glass;
GRANT SELECT (tenant_id, policy, days) ON app.retention_policy TO owner_app_open_break_glass;
GRANT INSERT (tenant_id, request_id, actor_kind, actor_id, action, entity_type, entity_id, changes,
              subject_party_id, reach_record_type, reach_record_id)
   ON app.audit_event TO owner_app_open_break_glass;
GRANT INSERT (tenant_id, kind, break_glass_id, recipient_membership_id)
   ON app.access_alert TO owner_app_open_break_glass;

REVOKE ALL ON FUNCTION
  app.open_break_glass(uuid, text, uuid, uuid, text, bytea, uuid, uuid[]) FROM PUBLIC;
GRANT CREATE ON SCHEMA app TO owner_app_open_break_glass;
ALTER FUNCTION app.open_break_glass(uuid, text, uuid, uuid, text, bytea, uuid, uuid[])
  OWNER TO owner_app_open_break_glass;
REVOKE CREATE ON SCHEMA app FROM owner_app_open_break_glass;

-- What the member who was let in read or did on the record while the grant
-- lasted, for a member who may review it. The audit log itself leaves these
-- out for a reviewer who cannot open the record, so this gives back only
-- which action and when.
CREATE FUNCTION app.break_glass_reads(grant_id uuid)
  RETURNS TABLE (audit_event_id uuid, action text, occurred_at timestamptz)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT e.id, e.action, e.occurred_at
    FROM app.break_glass g
    JOIN app.audit_event e ON e.tenant_id = g.tenant_id
         AND e.reach_record_type = g.record_type AND e.reach_record_id = g.record_id
         AND e.actor_id = g.membership_id
         AND e.occurred_at >= g.granted_at AND e.occurred_at <= g.expires_at
         AND e.action <> 'platform.break_glass.opened'
   WHERE g.tenant_id = app.current_tenant_id() AND g.id = break_glass_reads.grant_id
     AND EXISTS (SELECT FROM app.membership m
                  WHERE m.tenant_id = g.tenant_id AND m.id = app.current_membership_id()
                    AND m.status = 'active'
                    AND m.roles && ARRAY['tenant_admin', 'safeguarding_lead'])
   ORDER BY e.occurred_at, e.id
   LIMIT 500;
END;

GRANT USAGE ON SCHEMA app TO owner_app_break_glass_reads;
GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.current_membership_id()
   TO owner_app_break_glass_reads;
GRANT SELECT (tenant_id, id, status, roles) ON app.membership TO owner_app_break_glass_reads;
GRANT SELECT (tenant_id, id, membership_id, record_type, record_id, granted_at, expires_at)
   ON app.break_glass TO owner_app_break_glass_reads;
GRANT SELECT (tenant_id, id, action, occurred_at, actor_id, reach_record_type, reach_record_id)
   ON app.audit_event TO owner_app_break_glass_reads;
REVOKE ALL ON FUNCTION app.break_glass_reads(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.break_glass_reads(uuid) TO app_api;
GRANT CREATE ON SCHEMA app TO owner_app_break_glass_reads;
ALTER FUNCTION app.break_glass_reads(uuid) OWNER TO owner_app_break_glass_reads;
REVOKE CREATE ON SCHEMA app FROM owner_app_break_glass_reads;

-- The database checks the safeguarding lead by name above, so a funder cannot
-- change what one may do.
ALTER TABLE app.tenant_role DROP CONSTRAINT tenant_role_key_not_fixed;
ALTER TABLE app.tenant_role ADD CONSTRAINT tenant_role_key_not_fixed
  CHECK (key NOT IN ('tenant_admin', 'data_protection_lead', 'safeguarding_lead', 'applicant',
                     'trustee'));

-- -------------------------------------------------------------------- jobs

SELECT pgboss.create_queue('platform.access_alert_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.access_alert_scan',
  '{"policy": "standard", "deadLetter": "platform.access_alert_scan.dead"}');
SELECT pgboss.create_queue('platform.access_alert_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.access_alert_send',
  '{"policy": "exclusive", "deadLetter": "platform.access_alert_send.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('platform.access_alert_scan.dead', 'tenant'), ('platform.access_alert_scan', 'tenant'),
         ('platform.access_alert_send.dead', 'tenant'), ('platform.access_alert_send', 'tenant');
