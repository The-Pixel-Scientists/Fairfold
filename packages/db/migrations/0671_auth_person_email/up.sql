-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0671, up: somebody who changes the address they sign in with has
-- it changed on their record with each organisation too (ADR 0017). Until now
-- the record kept the address the account was made with, so letters about a
-- grant went on going to an address its owner had left.
--
-- The auth service holds no right outside its own schema, so it asks this
-- function, which takes an account and never an address: the address is the
-- one the account now has. Each record keeps the address it had in its value
-- history, and the audit event names the field and no value. Someone erased
-- is left alone.
--
-- For a self-hoster: the last statement brings records already behind up to
-- date, one row for each. It needs version 19 of the roles script, which
-- runs before every migration.

CREATE FUNCTION auth.follow_email(user_id uuid, request_id uuid)
  RETURNS integer
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  address text;
  behind record;
  followed integer := 0;
BEGIN
  SELECT pg_catalog.lower(u.email) INTO address
    FROM auth."user" u WHERE u.id = follow_email.user_id;
  IF address IS NULL OR follow_email.request_id IS NULL THEN
    RETURN 0;
  END IF;
  FOR behind IN
    SELECT pe.tenant_id, pe.id, pe.email
      FROM party.person pe
      JOIN party.party pa ON pa.tenant_id = pe.tenant_id AND pa.id = pe.id
     WHERE pe.user_id = follow_email.user_id AND pa.status <> 'erased'
       AND pe.email IS DISTINCT FROM address
     ORDER BY pe.tenant_id, pe.id
       FOR NO KEY UPDATE OF pa
  LOOP
    UPDATE party.person pe SET email = address
     WHERE pe.tenant_id = behind.tenant_id AND pe.id = behind.id;
    INSERT INTO party.value_history (tenant_id, party_id, party_kind, field_id, old_value, new_value)
    VALUES (behind.tenant_id, behind.id, 'person', 'person.email', behind.email, address);
    INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type,
                                 entity_id, subject_party_id, changes)
    VALUES (behind.tenant_id, follow_email.request_id, 'system', 'party.person.updated',
            'party.person', behind.id, behind.id, '{"party.person.email": {}}');
    followed := followed + 1;
  END LOOP;
  RETURN followed;
END
$function$;

-- The owner's rights. The guards on an erased party's rows and the audit
-- event's retention trigger run with them. The lock clause needs an UPDATE
-- right on party.party; its policy admits no new row, so it updates nothing.
GRANT USAGE ON SCHEMA app, auth, party TO owner_auth_follow_email;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO owner_auth_follow_email;
SET LOCAL ROLE owner_party_is_erased;
GRANT EXECUTE ON FUNCTION party.is_erased(uuid, uuid) TO owner_auth_follow_email;
RESET ROLE;
GRANT SELECT (id, email) ON auth."user" TO owner_auth_follow_email;
GRANT SELECT (tenant_id, id, status), UPDATE (updated_at)
   ON party.party TO owner_auth_follow_email;
GRANT SELECT (tenant_id, id, email, user_id), UPDATE (email)
   ON party.person TO owner_auth_follow_email;
GRANT INSERT (tenant_id, party_id, party_kind, field_id, old_value, new_value)
   ON party.value_history TO owner_auth_follow_email;
GRANT SELECT (tenant_id, policy, days) ON app.retention_policy TO owner_auth_follow_email;
GRANT INSERT (tenant_id, request_id, actor_kind, action, entity_type, entity_id,
              subject_party_id, changes)
   ON app.audit_event TO owner_auth_follow_email;

-- The owner's policies. No tenant is set, so the tenant policies, TO PUBLIC,
-- admit nothing, and these admit only what the function reads and writes.
CREATE POLICY follow_email_select ON auth."user" FOR SELECT
  TO owner_auth_follow_email USING (true);
CREATE POLICY follow_email_select ON party.party FOR SELECT
  TO owner_auth_follow_email USING (kind = 'person');
CREATE POLICY follow_email_lock ON party.party FOR UPDATE
  TO owner_auth_follow_email USING (kind = 'person') WITH CHECK (false);
CREATE POLICY follow_email_select ON party.person FOR SELECT
  TO owner_auth_follow_email USING (user_id IS NOT NULL);
CREATE POLICY follow_email_update ON party.person FOR UPDATE
  TO owner_auth_follow_email USING (user_id IS NOT NULL) WITH CHECK (user_id IS NOT NULL);
CREATE POLICY follow_email_insert ON party.value_history FOR INSERT
  TO owner_auth_follow_email WITH CHECK (field_id = 'person.email' AND changed_by IS NULL);
CREATE POLICY follow_email_select ON app.retention_policy FOR SELECT
  TO owner_auth_follow_email USING (policy = 'audit');
CREATE POLICY follow_email_insert ON app.audit_event FOR INSERT
  TO owner_auth_follow_email
  WITH CHECK (actor_kind = 'system' AND subject_party_id IS NOT NULL
              AND action = 'party.person.updated');

REVOKE ALL ON FUNCTION auth.follow_email(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.follow_email(uuid, uuid) TO app_auth;
GRANT CREATE ON SCHEMA auth TO owner_auth_follow_email;
ALTER FUNCTION auth.follow_email(uuid, uuid) OWNER TO owner_auth_follow_email;
REVOKE CREATE ON SCHEMA auth FROM owner_auth_follow_email;

SET LOCAL ROLE owner_auth_follow_email;
DO $behind$
BEGIN
  PERFORM auth.follow_email(u.id, pg_catalog.gen_random_uuid())
     FROM auth."user" u
    WHERE EXISTS (SELECT FROM party.person pe
                   WHERE pe.user_id = u.id AND pe.email IS DISTINCT FROM pg_catalog.lower(u.email)
                     AND pe.email NOT LIKE '%@erased.invalid');
END
$behind$;
RESET ROLE;
