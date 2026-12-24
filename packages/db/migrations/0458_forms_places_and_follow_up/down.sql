-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0458, down: forms open and close by date alone, and their
-- responses are a list. Limits, notes, who has a response and who watches a
-- form are lost. Waiting jobs would be lost with their queues, so the
-- rollback stops while any are queued; stop the worker first.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('forms.notice_fan_out', 'forms.notice_fan_out.dead',
                            'forms.notice_scan', 'forms.notice_scan.dead',
                            'forms.notice_send', 'forms.notice_send.dead',
                            'forms.receipt_send', 'forms.receipt_send.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The forms email queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('forms.notice_fan_out', 'forms.notice_fan_out.dead',
                'forms.notice_scan', 'forms.notice_scan.dead',
                'forms.notice_send', 'forms.notice_send.dead',
                'forms.receipt_send', 'forms.receipt_send.dead');
SELECT pgboss.delete_queue('forms.receipt_send');
SELECT pgboss.delete_queue('forms.receipt_send.dead');
SELECT pgboss.delete_queue('forms.notice_send');
SELECT pgboss.delete_queue('forms.notice_send.dead');
SELECT pgboss.delete_queue('forms.notice_scan');
SELECT pgboss.delete_queue('forms.notice_scan.dead');
SELECT pgboss.delete_queue('forms.notice_fan_out');
SELECT pgboss.delete_queue('forms.notice_fan_out.dead');

-- Migration 0447's definition.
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

-- Migration 0079's definition.
GRANT CREATE ON SCHEMA forms TO owner_forms_erase_subject;
SET LOCAL ROLE owner_forms_erase_subject;

CREATE OR REPLACE FUNCTION forms.erase_subject(party_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erase_tenant CONSTANT uuid := app.current_tenant_id();
  responses integer;
BEGIN
  IF erase_tenant IS NULL THEN
    RAISE EXCEPTION 'Erasure needs a tenant.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM FROM party.party p
   WHERE p.tenant_id = erase_tenant AND p.id = erase_subject.party_id AND p.status = 'erased';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A party''s forms data is erased only once the party is erased in this tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  UPDATE forms.response r SET answers = k.answers
    FROM (SELECT s.id,
                 COALESCE((SELECT pg_catalog.jsonb_object_agg(a.key, a.value)
                             FROM pg_catalog.jsonb_each(s.answers) AS a(key, value)
                            WHERE a.key IN (
                              SELECT q.field ->> 'id'
                                FROM pg_catalog.jsonb_path_query(v.definition,
                                       '$.sections[*].fields[*] ? (@.classification == "public" || @.classification == "internal")')
                                     AS q(field))),
                          '{}') AS answers
            FROM forms.response s
            JOIN forms.form_version v ON v.tenant_id = s.tenant_id AND v.id = s.form_version_id
           WHERE s.tenant_id = erase_tenant AND s.respondent_person_id = erase_subject.party_id)
         AS k
   WHERE r.tenant_id = erase_tenant AND r.id = k.id AND r.answers <> k.answers;
  GET DIAGNOSTICS responses = ROW_COUNT;
  RETURN pg_catalog.jsonb_build_object('forms.response', responses);
END
$function$;

RESET ROLE;
REVOKE CREATE ON SCHEMA forms FROM owner_forms_erase_subject;

-- Migration 0114's definition.
GRANT CREATE ON SCHEMA forms TO owner_forms_public_form;
SET LOCAL ROLE owner_forms_public_form;

DROP FUNCTION forms.public_form(text, uuid, uuid);

CREATE FUNCTION forms.public_form(
  slug text, form_id uuid, form_version_id uuid,
  OUT code text, OUT form_id uuid, OUT form_version_id uuid, OUT title text,
  OUT description text, OUT confirmation_message text, OUT definition jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH open_form AS (
    SELECT f.tenant_id, f.id, f.title, f.description, f.confirmation_message
      FROM app.tenant AS t
      JOIN app.tenant_module AS m ON m.tenant_id = t.id
      JOIN forms.form AS f ON f.tenant_id = t.id
     WHERE t.slug = public_form.slug AND t.status = 'active'
       AND m.module = 'forms' AND m.enabled
       AND f.id = public_form.form_id
       AND f.respondents IN ('anonymous', 'both') AND f.archived_at IS NULL
       AND (f.opens_at IS NULL OR f.opens_at <= pg_catalog.now())
       AND (f.closes_at IS NULL OR f.closes_at > pg_catalog.now())
       AND (SELECT v.respondents FROM forms.form_version AS v
             WHERE v.tenant_id = f.tenant_id AND v.form_id = f.id AND v.status = 'published'
             ORDER BY v.version DESC LIMIT 1) IN ('anonymous', 'both')),
  answered AS (
    SELECT f.id AS form_id, v.id AS form_version_id, f.title, f.description,
           f.confirmation_message, v.definition
      FROM open_form AS f
      JOIN forms.form_version AS v ON v.tenant_id = f.tenant_id AND v.form_id = f.id
     WHERE v.status = 'published' AND v.respondents IN ('anonymous', 'both')
       AND (public_form.form_version_id IS NULL OR v.id = public_form.form_version_id)
     ORDER BY v.version DESC
     LIMIT 1)
  SELECT CASE WHEN a.form_id IS NOT NULL THEN 'ok'
              WHEN EXISTS (SELECT FROM open_form) THEN 'form_changed'
              ELSE 'not_found' END,
         a.form_id, a.form_version_id, a.title, a.description, a.confirmation_message,
         a.definition
    FROM (SELECT) AS one
    LEFT JOIN answered AS a ON true;
END;

REVOKE ALL ON FUNCTION forms.public_form(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION forms.public_form(text, uuid, uuid) TO app_api;

RESET ROLE;
REVOKE CREATE ON SCHEMA forms FROM owner_forms_public_form;
DROP POLICY public_form_select ON forms.response;
REVOKE SELECT (tenant_id, form_id, status, spam_reason)
   ON forms.response FROM owner_forms_public_form;

-- Migration 0079's definition.
GRANT CREATE ON SCHEMA forms TO owner_forms_submit_public_response;
SET LOCAL ROLE owner_forms_submit_public_response;

CREATE OR REPLACE FUNCTION forms.submit_public_response(
  slug text, form_id uuid, form_version_id uuid, answers jsonb, token_hash bytea,
  key_hash bytea, request_hash bytea, proof_hash bytea, request_id uuid,
  OUT response_id uuid, OUT code text)
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  submit_tenant uuid;
  earlier record;
  refused text;
BEGIN
  SELECT t.id INTO submit_tenant
    FROM app.tenant t WHERE t.slug = submit_public_response.slug AND t.status = 'active';
  PERFORM FROM app.tenant_module m
   WHERE m.tenant_id = submit_tenant AND m.module = 'forms' AND m.enabled;
  IF NOT FOUND THEN
    code := 'not_found';
    RETURN;
  END IF;
  PERFORM FROM forms.form f
   WHERE f.tenant_id = submit_tenant AND f.id = submit_public_response.form_id
     AND f.respondents IN ('anonymous', 'both') AND f.archived_at IS NULL
     AND (f.opens_at IS NULL OR f.opens_at <= pg_catalog.now())
     AND (f.closes_at IS NULL OR f.closes_at > pg_catalog.now())
     AND (SELECT v.respondents FROM forms.form_version v
           WHERE v.tenant_id = f.tenant_id AND v.form_id = f.id AND v.status = 'published'
           ORDER BY v.version DESC LIMIT 1) IN ('anonymous', 'both');
  IF NOT FOUND THEN
    code := 'not_found';
    RETURN;
  END IF;
  PERFORM FROM forms.form_version v
   WHERE v.tenant_id = submit_tenant AND v.form_id = submit_public_response.form_id
     AND v.id = submit_public_response.form_version_id AND v.status = 'published'
     AND v.respondents IN ('anonymous', 'both');
  IF NOT FOUND THEN
    code := 'form_changed';
    RETURN;
  END IF;

  -- A second pass reads the response whose key the first pass's insert met.
  FOR attempt IN 1..2 LOOP
    SELECT r.id, r.request_hash INTO earlier
      FROM forms.response r
     WHERE r.tenant_id = submit_tenant AND r.form_id = submit_public_response.form_id
       AND r.idempotency_key_hash = submit_public_response.key_hash;
    IF FOUND THEN
      IF earlier.request_hash = submit_public_response.request_hash THEN
        response_id := earlier.id;
      ELSE
        code := 'key_reused';
      END IF;
      RETURN;
    END IF;
    BEGIN
      INSERT INTO forms.response (tenant_id, form_id, form_version_id, route, status, answers,
                                  idempotency_key_hash, request_hash, proof_hash)
      VALUES (submit_tenant, submit_public_response.form_id,
              submit_public_response.form_version_id, 'anonymous', 'submitted',
              submit_public_response.answers, submit_public_response.key_hash,
              submit_public_response.request_hash, submit_public_response.proof_hash)
      RETURNING id INTO response_id;
      INSERT INTO forms.respondent_token (tenant_id, response_id, token_hash)
      VALUES (submit_tenant, submit_public_response.response_id,
              submit_public_response.token_hash);
      INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type,
                                   entity_id, changes)
      VALUES (submit_tenant, submit_public_response.request_id, 'system',
              'forms.response.submitted', 'forms.response', submit_public_response.response_id,
              pg_catalog.jsonb_build_object(
                'forms.response.form_id',
                pg_catalog.jsonb_build_object('after', submit_public_response.form_id),
                'forms.response.form_version_id',
                pg_catalog.jsonb_build_object('after', submit_public_response.form_version_id)));
      RETURN;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS refused = CONSTRAINT_NAME;
      response_id := NULL;
      IF refused <> 'response_key_once' THEN
        code := CASE refused WHEN 'response_proof_once' THEN 'proof_used' ELSE 'key_reused' END;
        RETURN;
      END IF;
    END;
  END LOOP;
  RAISE EXCEPTION 'An idempotency key met a response this transaction cannot see.'
    USING ERRCODE = 'serialization_failure';
END
$function$;

RESET ROLE;
REVOKE CREATE ON SCHEMA forms FROM owner_forms_submit_public_response;
ALTER POLICY submit_public_response_select ON forms.response
  USING (route = 'anonymous');
REVOKE SELECT (spam_reason) ON forms.response FROM owner_forms_submit_public_response;

REVOKE SELECT (tenant_id, id, title, archived_at, confirmation_message)
   ON forms.form FROM app_worker;
DROP TABLE forms.form_watcher;
DROP TABLE forms.response_note;
DROP FUNCTION forms.prepare_note();

DROP TRIGGER keep_follow_up ON forms.response;
DROP FUNCTION forms.keep_follow_up();
DROP TRIGGER keep_places ON forms.response;
DROP FUNCTION forms.keep_places();
ALTER TABLE forms.response
  DROP COLUMN followed_up_by,
  DROP COLUMN followed_up_at,
  DROP COLUMN assigned_to,
  DROP COLUMN follow_up;

-- Migration 0079's definition.
CREATE OR REPLACE FUNCTION forms.set_archived_at()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.archived_at IS NOT NULL AND NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
    RAISE EXCEPTION 'An archived form stays archived.' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL THEN
    NEW.archived_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

ALTER TABLE forms.form
  DROP COLUMN follow_up,
  DROP COLUMN send_receipt,
  DROP COLUMN closed_message,
  DROP COLUMN one_each,
  DROP COLUMN response_limit;
