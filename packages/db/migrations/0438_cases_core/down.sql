-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0438, down: remove the cases schema, in reverse order.
-- Dropping it would lose every case (switching Case Management off, by
-- contrast, keeps them), so this refuses, before it changes anything, while
-- any cases table holds a row. Row-level security hides every tenant's
-- rows from migrator, but validating a check reads every row whatever the
-- policies. Outside development the rollback for this migration is a
-- restore from backup (ADR 0003). Nothing cascades: while a later
-- migration's objects still refer to these tables, this fails and changes
-- nothing.

DO $refuse$
DECLARE
  cases_table regclass;
BEGIN
  FOR cases_table IN SELECT c.oid FROM pg_catalog.pg_class c
                           WHERE c.relnamespace = 'cases'::regnamespace
                             AND c.relkind = 'r' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              cases_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0438 cannot be rolled back while cases holds rows: they would be lost with the schema.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('cases.erase_due', 'cases.erase_due.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The cases.erase_due queue holds jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue WHERE name IN ('cases.erase_due', 'cases.erase_due.dead');
SELECT pgboss.delete_queue('cases.erase_due');
SELECT pgboss.delete_queue('cases.erase_due.dead');

DROP POLICY reach_case_select ON app.audit_event;
ALTER TABLE app.audit_event DROP CONSTRAINT audit_event_names_case;

-- As migration 0049 left it. A ledger row for a client keeps this from going.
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
      PERFORM party.erase_party(entry.subject_party_id, NULL);
      re_erased := re_erased + 1;
    END IF;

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
    'answers_cleared', answers_cleared, 'files_erased', files_erased);
  INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type, entity_id,
                               changes)
  VALUES (reapply_tenant, restore_request, 'system', 'platform.erasure_ledger.reapplied',
          'platform.erasure_ledger', reapply_tenant, counts);
  RETURN counts;
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_reapply_erasure_ledger;
ALTER TABLE app.erasure_ledger DROP CONSTRAINT erasure_ledger_kind_check;
ALTER TABLE app.erasure_ledger ADD CONSTRAINT erasure_ledger_kind_check
  CHECK (kind IN ('party_erased', 'subject_key_destroyed'));
ALTER POLICY restore_mode_select ON app.restore_mode
  TO app_api, app_worker, migrator, owner_party_erase_party, owner_app_destroy_subject_key,
     owner_app_erase_file, owner_app_reapply_erasure_ledger;

DROP FUNCTION cases.breakdown(integer);
DROP FUNCTION cases.counts(integer);
DROP FUNCTION cases.erase(text, uuid, uuid);
DROP FUNCTION cases.repoint_party(uuid, uuid, boolean);
DROP FUNCTION cases.hold_back_copies(uuid, date);
DROP FUNCTION cases.hand_on_case(uuid, uuid, uuid[], uuid);
DROP FUNCTION cases.unreached_cases(uuid[]);
DROP FUNCTION cases.look_up(text, text, date);
DROP FUNCTION cases.open_break_glass(uuid, uuid, uuid, text, bytea);

DROP TABLE cases.copy_request;
DROP TABLE cases.outcome;
DROP TABLE cases.flag;
DROP TABLE cases.document;
DROP TABLE cases.appointment;
DROP TABLE cases.contact;
DROP TABLE cases.action;
DROP TABLE cases.goal;
DROP TABLE cases.assessment;
DROP TABLE cases.case_event;
-- The functions read these tables, and their policies call the functions.
DROP POLICY reach_select ON cases.case_access;
DROP POLICY reach_insert ON cases.case_access;
DROP POLICY reach_update ON cases.case_access;
DROP POLICY reach_delete ON cases.case_access;
DROP POLICY reach_select ON cases."case";
DROP POLICY reach_insert ON cases."case";
DROP POLICY reach_update ON cases."case";
DROP POLICY reach_select ON cases.client;
DROP POLICY reach_update ON cases.client;
DROP FUNCTION cases.reached_clients(boolean);
DROP FUNCTION cases.reaches_case(uuid, boolean);
DROP FUNCTION cases.named_cases(boolean);
DROP TABLE cases.case_access;
DROP TABLE cases.taken_response;
DROP TABLE cases."case";
DROP TABLE cases.client;
DROP TABLE cases.assessment_version;
DROP TABLE cases.assessment_form;
DROP TABLE cases.service;
DROP TABLE cases.setting;
DROP FUNCTION cases.set_last_contact();
DROP FUNCTION cases.link_file();
DROP FUNCTION cases.keep_finished();
DROP FUNCTION cases.refuse_erased_person();
DROP FUNCTION cases.keep_erased();
DROP FUNCTION cases.keep_somebody();
DROP FUNCTION cases.check_new_case();
DROP FUNCTION cases.keep_published();

SET LOCAL ROLE owner_app_open_break_glass;
REVOKE EXECUTE ON FUNCTION app.open_break_glass(uuid, text, uuid, uuid, text, bytea, uuid, uuid[])
  FROM owner_cases_open_break_glass;
RESET ROLE;
SET LOCAL ROLE owner_party_is_erased;
REVOKE EXECUTE ON FUNCTION party.is_erased(uuid, uuid) FROM owner_cases_erase, owner_cases_repoint_party;
RESET ROLE;
REVOKE ALL ON privacy.legal_hold FROM owner_cases_erase;
REVOKE ALL ON SCHEMA privacy FROM owner_cases_erase;
REVOKE ALL ON app.membership, app.team, app.team_member, app.break_glass, app.retention_policy,
  app.audit_event, app.access_alert, app.file, app.tenant, app.restore_mode, app.erasure_ledger,
  party.person FROM
  owner_cases_named_cases,
  owner_cases_reaches_case,
  owner_cases_reached_clients,
  owner_cases_open_break_glass,
  owner_cases_look_up,
  owner_cases_unreached_cases,
  owner_cases_hand_on_case,
  owner_cases_hold_back_copies,
  owner_cases_repoint_party,
  owner_cases_erase,
  owner_cases_counts,
  owner_cases_breakdown;
REVOKE ALL ON FUNCTION app.current_tenant_id(), app.current_membership_id() FROM
  owner_cases_named_cases,
  owner_cases_reaches_case,
  owner_cases_reached_clients,
  owner_cases_open_break_glass,
  owner_cases_look_up,
  owner_cases_unreached_cases,
  owner_cases_hand_on_case,
  owner_cases_hold_back_copies,
  owner_cases_repoint_party,
  owner_cases_erase,
  owner_cases_counts,
  owner_cases_breakdown;
REVOKE ALL ON SCHEMA app, party FROM
  owner_cases_named_cases,
  owner_cases_reaches_case,
  owner_cases_reached_clients,
  owner_cases_open_break_glass,
  owner_cases_look_up,
  owner_cases_unreached_cases,
  owner_cases_hand_on_case,
  owner_cases_hold_back_copies,
  owner_cases_repoint_party,
  owner_cases_erase,
  owner_cases_counts,
  owner_cases_breakdown;
DROP SCHEMA cases;
