-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0439, up: how long privacy records are kept (#398, ADR 0070), as
-- the classification map planned. A rights request goes, with its messages,
-- reminders, tasks and clock events, once it has been closed for the
-- tenant's period; so does a lifted legal hold. A breach goes, with its
-- assessments, once nobody has changed or assessed it for the period. Both
-- periods are six years unless the tenant sets its own, and never under one.
-- A request from somebody under an open legal hold stays, and so now does a
-- form response of theirs.
--
-- app.apply_retention() gains these targets. Its owner gets only the rights
-- they need, and a restrictive policy on each table holds even the owner to
-- closed requests, lifted holds and breaches at least a year old. Every
-- right and policy is listed in test/catalogue/app.ts.

ALTER TABLE app.retention_policy
  DROP CONSTRAINT retention_policy_policy_check,
  ADD CONSTRAINT retention_policy_policy_check
    CHECK (policy IN ('audit', 'crm_import_jobs', 'crm_import_rows', 'privacy_rights_request',
                      'privacy_breach')),
  ADD CONSTRAINT retention_policy_privacy_rights_request_minimum
    CHECK (policy <> 'privacy_rights_request' OR days >= 365),
  ADD CONSTRAINT retention_policy_privacy_breach_minimum
    CHECK (policy <> 'privacy_breach' OR days >= 365);

GRANT USAGE ON SCHEMA privacy TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, subject_person_id, clock_state), DELETE
   ON privacy.rights_request TO owner_app_apply_retention;
GRANT SELECT (tenant_id, request_id, kind, created_at), DELETE
   ON privacy.request_clock_event TO owner_app_apply_retention;
GRANT SELECT (tenant_id, request_id), DELETE ON privacy.request_task TO owner_app_apply_retention;
GRANT SELECT (tenant_id, request_id), DELETE ON privacy.request_message TO owner_app_apply_retention;
GRANT SELECT (tenant_id, request_id), DELETE
   ON privacy.request_reminder TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, person_id, lifted_at), DELETE
   ON privacy.legal_hold TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, updated_at), DELETE ON privacy.breach TO owner_app_apply_retention;
GRANT SELECT (tenant_id, breach_id, created_at), DELETE
   ON privacy.breach_assessment TO owner_app_apply_retention;
GRANT SELECT (respondent_person_id) ON forms.response TO owner_app_apply_retention;

CREATE POLICY retention_delete ON privacy.rights_request AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (clock_state = 'closed');
CREATE POLICY retention_delete ON privacy.request_message AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (EXISTS (SELECT FROM privacy.rights_request r
                  WHERE r.tenant_id = request_message.tenant_id AND r.id = request_message.request_id
                    AND r.clock_state = 'closed'));
CREATE POLICY retention_delete ON privacy.request_reminder AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (EXISTS (SELECT FROM privacy.rights_request r
                  WHERE r.tenant_id = request_reminder.tenant_id AND r.id = request_reminder.request_id
                    AND r.clock_state = 'closed'));
CREATE POLICY retention_delete ON privacy.request_task AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (EXISTS (SELECT FROM privacy.rights_request r
                  WHERE r.tenant_id = request_task.tenant_id AND r.id = request_task.request_id
                    AND r.clock_state = 'closed'));
CREATE POLICY retention_delete ON privacy.request_clock_event AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (EXISTS (SELECT FROM privacy.rights_request r
                  WHERE r.tenant_id = request_clock_event.tenant_id AND r.id = request_clock_event.request_id
                    AND r.clock_state = 'closed'));
CREATE POLICY retention_delete ON privacy.legal_hold AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (lifted_at < now() - interval '365 days');
CREATE POLICY retention_delete ON privacy.breach AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (updated_at < now() - interval '365 days');
CREATE POLICY retention_delete ON privacy.breach_assessment AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (created_at < now() - interval '365 days');

-- Replaced as its owner, so it keeps its owner and grants (ADR 0023). The
-- earlier targets are as migrations 0064 and 0113 wrote them, but that a
-- response from somebody under a legal hold stays.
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

    target := 'forms.response';
    DELETE FROM forms.response
     WHERE id = ANY (ARRAY(SELECT r.id FROM forms.response r
                            WHERE r.tenant_id = retention_tenant AND r.retain_until < cut_off
                              AND NOT EXISTS (SELECT FROM forms.respondent_token t
                                               WHERE t.tenant_id = r.tenant_id
                                                 AND t.response_id = r.id)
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

  IF removed > 0 THEN
    INSERT INTO app.audit_event
      (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
    VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system', 'platform.retention.applied',
            'platform.retention', retention_tenant,
            pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
  END IF;
  deleted := removed;
  anonymised := 0;
  RETURN NEXT;
END
$function$;

RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_apply_retention;
