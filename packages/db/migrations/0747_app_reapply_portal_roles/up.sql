-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0747, up: re-applying the erasure ledger after a restore, as
-- migration 0438, now also takes the portal roles from the removed membership
-- of somebody who was staff as well. Since migration 0745 those roles still
-- open the portal (#1199), so removing the membership is no longer enough.
-- The staff roles stay, as the record that they were staff, and the event is
-- the one an erasure writes. A funder may have deleted a role of its own that
-- only a removed member held, and no membership may be given it again, so it
-- goes too. Where that was the only staff role, the portal roles stay, since
-- a membership needs one: a removed membership of those alone opens nothing.

GRANT UPDATE (roles) ON app.membership TO owner_app_reapply_erasure_ledger;
-- The check on a funder's own roles (migration 0199) runs when roles change.
GRANT SELECT (tenant_id, key) ON app.tenant_role TO owner_app_reapply_erasure_ledger;
GRANT CREATE ON SCHEMA app TO owner_app_reapply_erasure_ledger;
SET LOCAL ROLE owner_app_reapply_erasure_ledger;
CREATE OR REPLACE FUNCTION app.reapply_erasure_ledger()
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  reapply_tenant CONSTANT uuid := app.current_tenant_id();
  restore_request uuid;
  entry record;
  party_status text;
  member record;
  application record;
  linked_file uuid;
  field_count integer;
  entries integer := 0;
  re_erased integer := 0;
  keys_destroyed integer := 0;
  absent integer := 0;
  memberships_removed integer := 0;
  answers_cleared integer := 0;
  files_erased integer := 0;
  cleared jsonb;
  cases_erased integer := 0;
  counts jsonb;
BEGIN
  IF reapply_tenant IS NULL THEN
    RAISE EXCEPTION 'Re-applying the erasure ledger needs a tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  SELECT m.request_id INTO restore_request FROM app.restore_mode m WHERE m.active;
  IF restore_request IS NULL THEN
    RAISE EXCEPTION 'The erasure ledger is re-applied only in restore mode.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  FOR entry IN
    SELECT l.subject_party_id, l.kind
      FROM app.erasure_ledger l
     WHERE l.tenant_id = reapply_tenant
     ORDER BY l.kind, l.erased_at, l.id
  LOOP
    entries := entries + 1;
    IF entry.kind = 'case_client_erased' THEN
      cleared := cases.erase('ledger', entry.subject_party_id, restore_request);
      IF cleared IS NULL THEN
        absent := absent + 1;
      ELSE
        cases_erased := cases_erased + pg_catalog.jsonb_array_length(cleared -> 'cases');
      END IF;
      CONTINUE;
    END IF;
    SELECT p.status INTO party_status
      FROM party.party p
     WHERE p.tenant_id = reapply_tenant AND p.id = entry.subject_party_id;
    IF NOT FOUND THEN
      absent := absent + 1;
      CONTINUE;
    END IF;
    IF entry.kind = 'subject_key_destroyed' THEN
      IF app.destroy_subject_key(entry.subject_party_id) THEN
        keys_destroyed := keys_destroyed + 1;
      END IF;
      CONTINUE;
    END IF;

    IF party_status <> 'erased' THEN
      SELECT m.id, m.status, m.roles INTO member
        FROM party.person p
        JOIN app.membership m ON m.tenant_id = p.tenant_id AND m.user_id = p.user_id
       WHERE p.tenant_id = reapply_tenant AND p.id = entry.subject_party_id
         AND m.status <> 'removed';
      IF member.id IS NOT NULL THEN
        IF member.status = 'active' AND 'tenant_admin' = ANY (member.roles)
           AND NOT EXISTS (SELECT FROM app.membership a
                            WHERE a.tenant_id = reapply_tenant AND a.id <> member.id
                              AND a.status = 'active' AND 'tenant_admin' = ANY (a.roles)) THEN
          RAISE EXCEPTION 'Re-applying the erasure ledger stopped: removing this membership would leave the tenant with no admin.'
            USING ERRCODE = 'ER001';
        END IF;
        UPDATE app.membership m SET status = 'removed'
         WHERE m.tenant_id = reapply_tenant AND m.id = member.id;
        INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type,
                                     entity_id, changes)
        VALUES (reapply_tenant, restore_request, 'system', 'platform.membership.removed',
                'platform.membership', member.id,
                pg_catalog.jsonb_build_object('app.membership.status',
                  pg_catalog.jsonb_build_object('before', member.status, 'after', 'removed')));
        memberships_removed := memberships_removed + 1;
      END IF;
      FOR member IN
        SELECT m.id, m.roles,
               COALESCE(
                 NULLIF(ARRAY(SELECT held.name
                                FROM pg_catalog.unnest(m.roles) WITH ORDINALITY AS held (name, place)
                               WHERE held.name NOT IN ('applicant', 'trustee')
                                 AND (held.name NOT LIKE 'custom\_%'
                                      OR EXISTS (SELECT FROM app.tenant_role t
                                                  WHERE t.tenant_id = reapply_tenant
                                                    AND t.key = held.name))
                               ORDER BY held.place), '{}'),
                 ARRAY(SELECT held.name
                         FROM pg_catalog.unnest(m.roles) WITH ORDINALITY AS held (name, place)
                        WHERE held.name IN ('applicant', 'trustee')
                        ORDER BY held.place)) AS kept_roles
          FROM party.person p
          JOIN app.membership m ON m.tenant_id = p.tenant_id AND m.user_id = p.user_id
         WHERE p.tenant_id = reapply_tenant AND p.id = entry.subject_party_id
           AND m.status = 'removed'
           AND m.roles && ARRAY['applicant', 'trustee']
           AND NOT m.roles <@ ARRAY['applicant', 'trustee']
      LOOP
        UPDATE app.membership m SET roles = member.kept_roles
         WHERE m.tenant_id = reapply_tenant AND m.id = member.id;
        INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type,
                                     entity_id, changes)
        VALUES (reapply_tenant, restore_request, 'system', 'platform.membership.roles_changed',
                'platform.membership', member.id,
                pg_catalog.jsonb_build_object('app.membership.roles',
                  pg_catalog.jsonb_build_object('before', member.roles,
                                                'after', member.kept_roles)));
      END LOOP;
      PERFORM party.erase_party(entry.subject_party_id, NULL);
      re_erased := re_erased + 1;
    END IF;
    cleared := cases.erase('person', entry.subject_party_id, restore_request);
    cases_erased := cases_erased + pg_catalog.jsonb_array_length(cleared -> 'cases');

    FOR application IN
      SELECT a.id,
             ARRAY(SELECT stored.key
                     FROM pg_catalog.jsonb_object_keys(a.answers) AS stored(key)
                    WHERE NOT EXISTS (
                      SELECT FROM pg_catalog.jsonb_array_elements(v.definition -> 'sections') AS s(section),
                                  pg_catalog.jsonb_array_elements(section -> 'fields') AS f(field)
                       WHERE field ->> 'id' = stored.key AND field ->> 'type' <> 'content'
                         AND field ->> 'classification' IN ('public', 'internal'))) AS field_ids
        FROM grants.application a
        JOIN grants.form_version v ON v.tenant_id = a.tenant_id AND v.id = a.form_version_id
       WHERE a.tenant_id = reapply_tenant AND a.applicant_person_id = entry.subject_party_id
    LOOP
      field_count := pg_catalog.cardinality(application.field_ids);
      IF field_count > 0 THEN
        FOR batch IN 0 .. (field_count - 1) / 500 LOOP
          answers_cleared := answers_cleared
            + grants.clear_answer_fields(application.id,
                application.field_ids[batch * 500 + 1 : (batch + 1) * 500]);
        END LOOP;
      END IF;
      FOR linked_file IN
        SELECT l.file_id
          FROM grants.application_file l
         WHERE l.tenant_id = reapply_tenant AND l.application_id = application.id
         ORDER BY l.file_id
      LOOP
        IF app.erase_file(linked_file, NULL) THEN
          files_erased := files_erased + 1;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  counts := pg_catalog.jsonb_build_object(
    'entries', entries, 're_erased', re_erased, 'keys_destroyed', keys_destroyed,
    'absent', absent, 'memberships_removed', memberships_removed,
    'answers_cleared', answers_cleared, 'files_erased', files_erased,
    'cases_erased', cases_erased);
  INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type, entity_id,
                               changes)
  VALUES (reapply_tenant, restore_request, 'system', 'platform.erasure_ledger.reapplied',
          'platform.erasure_ledger', reapply_tenant, counts);
  RETURN counts;
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_reapply_erasure_ledger;
