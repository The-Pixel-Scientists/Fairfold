-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0467, down: nobody is handed files through a rights request. It
-- refuses, before it changes anything, while a request holds one, as migration
-- 0163's does and for its reasons: the file would stay, linked to nothing.

DO $refuse$
BEGIN
  ALTER TABLE privacy.request_file ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0467 cannot be rolled back while a rights request holds a file: it would be lost with its table.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

REVOKE SELECT (status), UPDATE (status, outcome_code) ON privacy.request_reminder FROM app_api;
-- An email about a file that has gone says nothing worth keeping.
ALTER TABLE privacy.request_reminder NO FORCE ROW LEVEL SECURITY;
DELETE FROM privacy.request_reminder WHERE kind = 'file';
ALTER TABLE privacy.request_reminder FORCE ROW LEVEL SECURITY;
ALTER TABLE privacy.request_reminder
  DROP CONSTRAINT request_reminder_kind_check,
  ADD CONSTRAINT request_reminder_kind_check
    CHECK (kind IN ('due_soon', 'overdue', 'received', 'message')),
  DROP CONSTRAINT request_reminder_outcome_code_check,
  ADD CONSTRAINT request_reminder_outcome_code_check
    CHECK (outcome_code IN ('request_closed', 'date_moved', 'no_recipient', 'delivery_failed'));

-- app.erase_file() as migration 0462 made it.
GRANT CREATE ON SCHEMA app TO owner_app_erase_file;
SET LOCAL ROLE owner_app_erase_file;

CREATE OR REPLACE FUNCTION app.erase_file(file_id uuid, job_request_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erase_tenant CONSTANT uuid := app.current_tenant_id();
  erased integer;
BEGIN
  IF erase_tenant IS NULL THEN
    RAISE EXCEPTION 'Erasure needs a tenant.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM FROM app.job_request r
    JOIN party.party p ON p.tenant_id = r.tenant_id AND p.id::text = r.filters ->> 'partyId'
   WHERE r.tenant_id = erase_tenant AND r.id = erase_file.job_request_id
     AND r.kind = 'erasure' AND r.permission = 'platform.erasure.request'
     AND r.status = 'running' AND p.status = 'erased';
  IF NOT FOUND
     AND NOT (erase_file.job_request_id IS NULL
              AND EXISTS (SELECT FROM app.restore_mode m WHERE m.active)
              AND EXISTS (SELECT FROM party.party p
                            JOIN app.erasure_ledger e
                              ON e.tenant_id = p.tenant_id AND e.subject_party_id = p.id
                           WHERE p.tenant_id = erase_tenant AND p.status = 'erased'
                             AND e.kind = 'party_erased'
                             AND p.id IN (
                               SELECT a.applicant_person_id
                                 FROM grants.application_file l
                                 JOIN grants.application a
                                   ON a.tenant_id = l.tenant_id AND a.id = l.application_id
                                WHERE l.tenant_id = erase_tenant AND l.file_id = erase_file.file_id
                                UNION ALL
                               SELECT about.party_id
                                 FROM crm.logged_email_file l
                                 JOIN crm.logged_email_party about
                                   ON about.tenant_id = l.tenant_id AND about.email_id = l.email_id
                                WHERE l.tenant_id = erase_tenant
                                  AND l.file_id = erase_file.file_id
                                UNION ALL
                               SELECT v.person_id
                                 FROM volunteers.receipt l
                                 JOIN volunteers.expense_claim c
                                   ON c.tenant_id = l.tenant_id AND c.id = l.claim_id
                                 JOIN volunteers.volunteer v
                                   ON v.tenant_id = c.tenant_id AND v.id = c.volunteer_id
                                WHERE l.tenant_id = erase_tenant
                                  AND l.file_id = erase_file.file_id))) THEN
    RAISE EXCEPTION 'Erasing a file needs a running erasure request of this tenant whose party is erased, or in restore mode its ledger row.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE app.file f SET erased_at = pg_catalog.now()
   WHERE f.tenant_id = erase_tenant AND f.id = erase_file.file_id AND f.erased_at IS NULL;
  GET DIAGNOSTICS erased = ROW_COUNT;
  RETURN erased = 1;
END
$function$;

RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_erase_file;

-- app.apply_retention() as migration 0466 made it.
GRANT CREATE ON SCHEMA app TO owner_app_apply_retention;
SET LOCAL ROLE owner_app_apply_retention;

CREATE OR REPLACE FUNCTION app.apply_retention(policy text)
  RETURNS TABLE (target text, deleted integer, anonymised integer)
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  retention_tenant CONSTANT uuid := app.current_tenant_id();
  batch_size CONSTANT integer := 1000;
  minimum_days integer;
  setting_days integer;
  cut_off timestamptz;
  removed integer;
  emptied integer := 0;
  due uuid[];
BEGIN
  IF retention_tenant IS NULL THEN
    RAISE EXCEPTION 'Retention applies only with a tenant set.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF policy = 'audit' THEN
    RAISE EXCEPTION 'The audit policy is applied by app.purge_expired_audit().'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Volunteers and Membership each work out who is due and clear them, as this
  -- function's owner. The condition keeps the other from running at all.
  IF policy IN ('volunteer_records', 'member_writing') THEN
    FOR target, deleted, anonymised IN
      SELECT c.target, c.deleted, c.anonymised FROM volunteers.clear_due_records(200) AS c
       WHERE policy = 'volunteer_records'
      UNION ALL
      SELECT c.target, c.deleted, c.anonymised FROM membership.clear_due_writing(200) AS c
       WHERE policy = 'member_writing'
    LOOP
      IF deleted + anonymised > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target)
                  || CASE WHEN anonymised > 0
                          THEN pg_catalog.jsonb_build_object('anonymised', anonymised)
                          ELSE pg_catalog.jsonb_build_object('deleted', deleted) END);
      END IF;
      RETURN NEXT;
    END LOOP;
    RETURN;
  END IF;

  IF policy = 'forms_responses' THEN
    cut_off := pg_catalog.now() - interval '1 day';
    target := 'forms.respondent_token';
    DELETE FROM forms.respondent_token
     WHERE id = ANY (ARRAY(SELECT t.id FROM forms.respondent_token t
                            WHERE t.tenant_id = retention_tenant AND t.expires_at < cut_off
                            LIMIT batch_size));
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed > 0 THEN
      INSERT INTO app.audit_event
        (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
      VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
              'platform.retention.applied', 'platform.retention', retention_tenant,
              pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
    END IF;
    deleted := removed;
    anonymised := 0;
    RETURN NEXT;

    target := 'forms.response_note';
    DELETE FROM forms.response_note
     WHERE id = ANY (ARRAY(SELECT n.id FROM forms.response_note n
                            WHERE n.tenant_id = retention_tenant AND n.retain_until < cut_off
                              AND NOT EXISTS (SELECT FROM forms.response r
                                                JOIN privacy.legal_hold h
                                                  ON h.tenant_id = r.tenant_id
                                                 AND h.person_id = r.respondent_person_id
                                                 AND h.lifted_at IS NULL
                                               WHERE r.tenant_id = n.tenant_id
                                                 AND r.id = n.response_id)
                            LIMIT batch_size));
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed > 0 THEN
      INSERT INTO app.audit_event
        (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
      VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
              'platform.retention.applied', 'platform.retention', retention_tenant,
              pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
    END IF;
    deleted := removed;
    RETURN NEXT;

    target := 'forms.response';
    DELETE FROM forms.response
     WHERE id = ANY (ARRAY(SELECT r.id FROM forms.response r
                            WHERE r.tenant_id = retention_tenant AND r.retain_until < cut_off
                              AND NOT EXISTS (SELECT FROM forms.respondent_token t
                                               WHERE t.tenant_id = r.tenant_id
                                                 AND t.response_id = r.id)
                              AND NOT EXISTS (SELECT FROM forms.response_note n
                                               WHERE n.tenant_id = r.tenant_id
                                                 AND n.response_id = r.id)
                              AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                               WHERE h.tenant_id = r.tenant_id
                                                 AND h.person_id = r.respondent_person_id
                                                 AND h.lifted_at IS NULL)
                            LIMIT batch_size));
  ELSIF policy = 'privacy_rights_request' OR policy = 'privacy_breach' THEN
    -- A year at least; six years unless the tenant has set its own period.
    SELECT p.days INTO setting_days
      FROM app.retention_policy p
     WHERE p.tenant_id = retention_tenant AND p.policy = apply_retention.policy;
    cut_off := pg_catalog.now()
      - pg_catalog.make_interval(days => GREATEST(365, COALESCE(setting_days, 2190)));

    IF policy = 'privacy_rights_request' THEN
      -- The requests to delete, with everything that hangs on them.
      due := ARRAY(SELECT r.id FROM privacy.rights_request r
                    WHERE r.tenant_id = retention_tenant AND r.clock_state = 'closed'
                      AND EXISTS (SELECT FROM privacy.request_clock_event e
                                   WHERE e.tenant_id = r.tenant_id AND e.request_id = r.id
                                     AND e.kind = 'closed' AND e.created_at < cut_off)
                      AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                       WHERE h.tenant_id = r.tenant_id
                                         AND h.person_id = r.subject_person_id
                                         AND h.lifted_at IS NULL)
                    LIMIT batch_size);
      target := 'privacy.request_message';
      DELETE FROM privacy.request_message
       WHERE tenant_id = retention_tenant AND request_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.request_reminder';
      DELETE FROM privacy.request_reminder
       WHERE tenant_id = retention_tenant AND request_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.request_task';
      DELETE FROM privacy.request_task
       WHERE tenant_id = retention_tenant AND request_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.request_clock_event';
      DELETE FROM privacy.request_clock_event
       WHERE tenant_id = retention_tenant AND request_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.rights_request';
      DELETE FROM privacy.rights_request
       WHERE tenant_id = retention_tenant AND id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.legal_hold';
      DELETE FROM privacy.legal_hold
       WHERE id = ANY (ARRAY(SELECT h.id FROM privacy.legal_hold h
                              WHERE h.tenant_id = retention_tenant AND h.lifted_at < cut_off
                              LIMIT batch_size));
    ELSE
      -- A breach nobody has changed or assessed since, with its assessments.
      due := ARRAY(SELECT b.id FROM privacy.breach b
                    WHERE b.tenant_id = retention_tenant AND b.updated_at < cut_off
                      AND NOT EXISTS (SELECT FROM privacy.breach_assessment a
                                       WHERE a.tenant_id = b.tenant_id AND a.breach_id = b.id
                                         AND a.created_at >= cut_off)
                    LIMIT batch_size);
      target := 'privacy.breach_assessment';
      DELETE FROM privacy.breach_assessment
       WHERE tenant_id = retention_tenant AND breach_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.breach';
      DELETE FROM privacy.breach
       WHERE tenant_id = retention_tenant AND id = ANY (due);
    END IF;
  ELSIF policy = 'gift_aid_records' THEN
    -- Emptied and not deleted: the claim keeps its amounts, which name nobody.
    cut_off := pg_catalog.now() - interval '1 day';
    target := 'fundraising.claim_line';
    UPDATE fundraising.claim_line
       SET title = NULL, first_name = NULL, last_name = NULL, house = NULL, postcode = NULL,
           emptied_at = pg_catalog.now()
     WHERE id = ANY (ARRAY(SELECT l.id FROM fundraising.claim_line l
                            WHERE l.tenant_id = retention_tenant AND l.emptied_at IS NULL
                              AND l.keep_until < cut_off
                              AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                               WHERE h.tenant_id = l.tenant_id
                                                 AND h.person_id = l.donor_party_id
                                                 AND h.lifted_at IS NULL)
                            LIMIT batch_size));
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed > 0 THEN
      INSERT INTO app.audit_event
        (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
      VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
              'platform.retention.applied', 'platform.retention', retention_tenant,
              pg_catalog.jsonb_build_object('policy', policy, 'target', target,
                                            'anonymised', removed));
    END IF;
    deleted := 0;
    anonymised := removed;
    RETURN NEXT;

    -- One that still covers what its donor gives next stays while they are on record.
    target := 'fundraising.declaration';
    UPDATE fundraising.declaration
       SET title = NULL, first_name = NULL, last_name = NULL, house = NULL, address = NULL,
           postcode = NULL, emptied_at = pg_catalog.now()
     WHERE id = ANY (ARRAY(SELECT d.id FROM fundraising.declaration d
                             JOIN party.party p
                               ON p.tenant_id = d.tenant_id AND p.id = d.donor_party_id
                            WHERE d.tenant_id = retention_tenant AND d.emptied_at IS NULL
                              AND d.keep_until < cut_off
                              AND (d.gift_id IS NOT NULL OR d.ended_on IS NOT NULL
                                   OR p.status = 'erased')
                              AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                               WHERE h.tenant_id = d.tenant_id
                                                 AND h.person_id = d.donor_party_id
                                                 AND h.lifted_at IS NULL)
                            LIMIT batch_size));
    GET DIAGNOSTICS emptied = ROW_COUNT;
  ELSE
    minimum_days := CASE policy WHEN 'crm_import_rows' THEN 30 WHEN 'crm_import_jobs' THEN 90 END;
    IF minimum_days IS NULL THEN
      RAISE EXCEPTION 'No retention targets exist for this policy.'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;

    SELECT p.days INTO setting_days
      FROM app.retention_policy p
     WHERE p.tenant_id = retention_tenant AND p.policy = apply_retention.policy;
    cut_off := pg_catalog.now()
      - pg_catalog.make_interval(days => GREATEST(minimum_days, COALESCE(setting_days, 0)));

    IF policy = 'crm_import_rows' THEN
      target := 'crm.import_row';
      DELETE FROM crm.import_row
       WHERE id = ANY (ARRAY(SELECT r.id FROM crm.import_row r
                               JOIN crm.import_job j ON j.tenant_id = r.tenant_id AND j.id = r.job_id
                              WHERE r.tenant_id = retention_tenant AND j.updated_at < cut_off
                              LIMIT batch_size));
    ELSE
      target := 'crm.import_job';
      DELETE FROM crm.import_job
       WHERE id = ANY (ARRAY(SELECT j.id FROM crm.import_job j
                              WHERE j.tenant_id = retention_tenant AND j.updated_at < cut_off
                                AND NOT EXISTS (SELECT FROM crm.import_row r
                                                 WHERE r.tenant_id = j.tenant_id AND r.job_id = j.id)
                              LIMIT batch_size));
    END IF;
  END IF;
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF policy = 'gift_aid_records' THEN
    -- Its rows were emptied, and stay.
    removed := 0;
  END IF;

  IF removed > 0 OR emptied > 0 THEN
    INSERT INTO app.audit_event
      (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
    VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system', 'platform.retention.applied',
            'platform.retention', retention_tenant,
            pg_catalog.jsonb_build_object('policy', policy, 'target', target)
              || CASE WHEN emptied > 0 THEN pg_catalog.jsonb_build_object('anonymised', emptied)
                      ELSE pg_catalog.jsonb_build_object('deleted', removed) END);
  END IF;
  deleted := removed;
  anonymised := emptied;
  RETURN NEXT;
END
$function$;

RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_apply_retention;

DROP TABLE privacy.request_file;
DROP FUNCTION privacy.keep_request_file();
DROP FUNCTION privacy.check_request_file();
REVOKE ALL (tenant_id, id, subject_person_id) ON privacy.rights_request FROM owner_app_erase_file;
REVOKE USAGE ON SCHEMA privacy FROM owner_app_erase_file;
