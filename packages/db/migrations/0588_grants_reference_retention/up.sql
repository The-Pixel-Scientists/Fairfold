-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0588, up: a referee's name, address and words go once they have done
-- their work (ADR 0117). They were kept for as long as the organisation had an
-- account, and the referee never gave us their own details.
--
-- A reference, and the referees an applicant named, go a year after the applicant
-- is told the decision or withdraws. For an application never sent, the year runs
-- from the day its round closed. An organisation can set its own period under Data
-- retention, of 90 days or more. A request nobody answered goes 90 days after its
-- link stopped working, with the name the applicant gave for that person.
--
-- Everything stays while the applicant is on a legal hold. The nightly sweep
-- reaches grants.clear_due_references() through
-- app.apply_retention('grant_references'), whose owner alone may call it.

ALTER TABLE app.retention_policy
  DROP CONSTRAINT retention_policy_policy_check,
  ADD CONSTRAINT retention_policy_policy_check
    CHECK (policy IN ('audit', 'crm_import_jobs', 'crm_import_rows', 'privacy_rights_request',
                      'privacy_breach', 'grant_references')),
  ADD CONSTRAINT retention_policy_grant_references_minimum
    CHECK (policy <> 'grant_references' OR days >= 90);

GRANT USAGE ON SCHEMA grants TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, applicant_person_id, round_id, status, withdrawn_at)
   ON grants.application TO owner_app_apply_retention;
GRANT SELECT (tenant_id, application_id, released_at)
   ON grants.decision TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, closes_at) ON grants.round TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, application_id, email, status, asked_at, expires_at), DELETE
   ON grants.reference TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, reference_id, created_at), DELETE
   ON grants.reference_answer TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, application_id, email, created_at), DELETE
   ON grants.named_referee TO owner_app_apply_retention;

-- What holds even the function's owner to rows as old as the shortest period.
CREATE POLICY retention_delete ON grants.reference AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention USING (asked_at < now() - interval '90 days');
CREATE POLICY retention_delete ON grants.reference_answer AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention USING (created_at < now() - interval '90 days');
CREATE POLICY retention_delete ON grants.named_referee AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention USING (created_at < now() - interval '90 days');

-- Whether the applicant was told the decision, withdrew, or never sent the
-- application before their round closed, all before the time given.
CREATE FUNCTION grants.application_over(tenant_id uuid, application_id uuid, before timestamptz)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT EXISTS (
    SELECT FROM grants.application AS a
      JOIN grants.round AS r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
      LEFT JOIN grants.decision AS d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
     WHERE a.tenant_id = application_over.tenant_id AND a.id = application_over.application_id
       AND (a.withdrawn_at < application_over.before OR d.released_at < application_over.before
            OR (a.status = 'draft' AND r.closes_at < application_over.before)));
END;
REVOKE ALL ON FUNCTION grants.application_over(uuid, uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION grants.application_over(uuid, uuid, timestamptz)
   TO owner_app_apply_retention;

-- Whether an open legal hold names the person who made the application.
CREATE FUNCTION grants.applicant_on_hold(tenant_id uuid, application_id uuid)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT EXISTS (
    SELECT FROM grants.application AS a
      JOIN privacy.legal_hold AS h
        ON h.tenant_id = a.tenant_id AND h.person_id = a.applicant_person_id
     WHERE a.tenant_id = applicant_on_hold.tenant_id AND a.id = applicant_on_hold.application_id
       AND h.lifted_at IS NULL);
END;
REVOKE ALL ON FUNCTION grants.applicant_on_hold(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION grants.applicant_on_hold(uuid, uuid) TO owner_app_apply_retention;

-- Deletes at most so many references, with their answers, and the people whose
-- applicants named them, and says how many of each. Answers go first, so a night's
-- work never stops at a foreign key.
CREATE FUNCTION grants.clear_due_references(at_most integer)
  RETURNS TABLE (target text, deleted integer, anonymised integer)
  LANGUAGE plpgsql
  VOLATILE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  clear_tenant CONSTANT uuid := app.current_tenant_id();
  shortest CONSTANT timestamptz := pg_catalog.now() - interval '90 days';
  setting_days integer;
  cut_off timestamptz;
  due uuid[];
BEGIN
  SELECT p.days INTO setting_days
    FROM app.retention_policy AS p
   WHERE p.tenant_id = clear_tenant AND p.policy = 'grant_references';
  cut_off := pg_catalog.now()
    - pg_catalog.make_interval(days => GREATEST(90, COALESCE(setting_days, 365)));
  anonymised := 0;

  due := ARRAY(SELECT r.id FROM grants.reference AS r
                WHERE r.tenant_id = clear_tenant AND r.asked_at < shortest
                  AND ((r.status = 'asked' AND r.expires_at < shortest)
                       OR grants.application_over(r.tenant_id, r.application_id, cut_off))
                  AND NOT grants.applicant_on_hold(r.tenant_id, r.application_id)
                LIMIT clear_due_references.at_most);

  target := 'grants.reference_answer';
  DELETE FROM grants.reference_answer AS gone
   WHERE gone.tenant_id = clear_tenant AND gone.reference_id = ANY (due);
  GET DIAGNOSTICS deleted = ROW_COUNT;
  RETURN NEXT;

  target := 'grants.named_referee';
  DELETE FROM grants.named_referee AS gone
   WHERE gone.tenant_id = clear_tenant
     AND gone.id = ANY (ARRAY(
           SELECT n.id FROM grants.named_referee AS n
            WHERE n.tenant_id = clear_tenant AND n.created_at < shortest
              AND (EXISTS (SELECT FROM grants.reference AS r
                            WHERE r.tenant_id = n.tenant_id AND r.id = ANY (due)
                              AND r.application_id = n.application_id
                              AND pg_catalog.lower(r.email) = pg_catalog.lower(n.email))
                   OR (grants.application_over(n.tenant_id, n.application_id, cut_off)
                       AND NOT grants.applicant_on_hold(n.tenant_id, n.application_id)))));
  GET DIAGNOSTICS deleted = ROW_COUNT;
  RETURN NEXT;

  target := 'grants.reference';
  DELETE FROM grants.reference AS gone
   WHERE gone.tenant_id = clear_tenant AND gone.id = ANY (due);
  GET DIAGNOSTICS deleted = ROW_COUNT;
  RETURN NEXT;
END
$function$;
REVOKE ALL ON FUNCTION grants.clear_due_references(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION grants.clear_due_references(integer) TO owner_app_apply_retention;

-- Replaced as its owner, so it keeps its owner and grants (ADR 0023). The
-- other targets are as migration 0505 wrote them.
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

  -- Volunteers, Membership, Payments, Due Diligence, Fundraising and Grants each
  -- work out what is due and clear it, as this function's owner. The conditions keep the others from
  -- running at all.
  IF policy IN ('volunteer_records', 'member_writing', 'bank_details',
                'due_diligence_records', 'payment_payers', 'grant_references') THEN
    FOR target, deleted, anonymised IN
      SELECT c.target, c.deleted, c.anonymised FROM volunteers.clear_due_records(200) AS c
       WHERE policy = 'volunteer_records'
      UNION ALL
      SELECT c.target, c.deleted, c.anonymised FROM membership.clear_due_writing(200) AS c
       WHERE policy = 'member_writing'
      UNION ALL
      SELECT c.target, c.deleted, c.anonymised FROM finance.clear_due_details(200) AS c
       WHERE policy = 'bank_details'
      UNION ALL
      SELECT c.target, c.deleted, c.anonymised FROM assure.clear_due_records(1000) AS c
       WHERE policy = 'due_diligence_records'
      UNION ALL
      SELECT c.target, c.deleted, c.anonymised FROM fundraising.clear_due_payers(1000) AS c
       WHERE policy = 'payment_payers'
      UNION ALL
      SELECT c.target, c.deleted, c.anonymised FROM grants.clear_due_references(1000) AS c
       WHERE policy = 'grant_references'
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
      -- A copy handed to somebody goes long before the request does.
      target := 'privacy.request_file';
      DELETE FROM privacy.request_file
       WHERE id = ANY (ARRAY(SELECT f.id FROM privacy.request_file f
                               JOIN privacy.rights_request r
                                 ON r.tenant_id = f.tenant_id AND r.id = f.request_id
                              WHERE f.tenant_id = retention_tenant
                                AND f.created_at < pg_catalog.now() - interval '90 days'
                                AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                                 WHERE h.tenant_id = r.tenant_id
                                                   AND h.person_id = r.subject_person_id
                                                   AND h.lifted_at IS NULL)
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
                      AND NOT EXISTS (SELECT FROM privacy.request_file f
                                       WHERE f.tenant_id = r.tenant_id AND f.request_id = r.id)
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
      -- A breach nobody has changed or assessed since, with its assessments. Any
      -- email about a deadline is no record worth keeping longer than that.
      due := ARRAY(SELECT b.id FROM privacy.breach b
                    WHERE b.tenant_id = retention_tenant AND b.updated_at < cut_off
                      AND NOT EXISTS (SELECT FROM privacy.breach_assessment a
                                       WHERE a.tenant_id = b.tenant_id AND a.breach_id = b.id
                                         AND a.created_at >= cut_off)
                    LIMIT batch_size);
      target := 'privacy.deadline_reminder';
      DELETE FROM privacy.deadline_reminder
       WHERE tenant_id = retention_tenant
         AND (breach_id = ANY (due)
              OR id = ANY (ARRAY(SELECT m.id FROM privacy.deadline_reminder m
                                  WHERE m.tenant_id = retention_tenant AND m.updated_at < cut_off
                                  LIMIT batch_size)));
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
